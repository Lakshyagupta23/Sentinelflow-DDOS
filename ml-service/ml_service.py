import hmac
import logging
import os
import threading
import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from train_model import train_model

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("sentinelflow.ml")

app = FastAPI(title="Sentinel AI - Anomaly Detection Engine")


class TrafficFeatures(BaseModel):
    trafficVolume: float = Field(ge=0, le=1_000_000, allow_inf_nan=False)
    requestRate: float = Field(ge=0, le=100_000_000, allow_inf_nan=False)
    tcp_syn_ratio: float = Field(ge=0, le=1, allow_inf_nan=False)
    udp_ratio: float = Field(ge=0, le=1, allow_inf_nan=False)
    http_ratio: float = Field(ge=0, le=1, allow_inf_nan=False)
    ip_entropy: float = Field(ge=0, le=32, allow_inf_nan=False)


MODEL_PATH = os.path.join(os.path.dirname(__file__), "model.joblib")
_model_lock = threading.RLock()
model = None


def _require_api_key(authorization: str | None, x_api_key: str | None):
    expected = os.getenv("ML_API_KEY", "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="ML_API_KEY must be configured for retraining.")
    provided = (x_api_key or "").strip()
    if not provided and authorization:
        scheme, _, value = authorization.partition(" ")
        if scheme.lower() == "bearer":
            provided = value.strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


def load_or_train_model():
    global model
    with _model_lock:
        if os.path.exists(MODEL_PATH):
            try:
                model = joblib.load(MODEL_PATH)
                logger.info("ML model loaded successfully.")
                return True
            except Exception:
                logger.exception("Existing model could not be loaded (version skew or corruption); retraining baseline model.")
                try:
                    os.remove(MODEL_PATH)
                except OSError:
                    pass

        logger.info("Generating baseline Isolation Forest model (synthetic baseline data).")
        try:
            train_model()
        except Exception:
            logger.exception("Error training baseline model")
            return False

        if os.path.exists(MODEL_PATH):
            try:
                model = joblib.load(MODEL_PATH)
                logger.info("ML baseline model retrained and loaded successfully.")
                return True
            except Exception:
                logger.exception("Error loading retrained model")
                return False
        return False


load_or_train_model()


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "model_loaded": model is not None,
    }


@app.post("/predict")
def predict(features: TrafficFeatures):
    with _model_lock:
        current = model
    if current is None:
        if not load_or_train_model():
            raise HTTPException(status_code=503, detail="Anomaly detection model is not loaded.")
        with _model_lock:
            current = model
    if current is None:
        raise HTTPException(status_code=503, detail="Anomaly detection model is not loaded.")

    try:
        data = pd.DataFrame([features.model_dump()])
        prediction = current.predict(data)[0]
        decision_val = current.decision_function(data)[0]
        anomaly_score = float(1.0 / (1.0 + np.exp(np.clip(decision_val * 10, -60, 60))))
        is_anomaly = bool(prediction == -1)

        return {
            "anomaly": is_anomaly,
            "score": round(anomaly_score, 4),
            "details": {
                "classification": "anomaly" if is_anomaly else "normal",
                "decision_value": round(float(decision_val), 4),
            },
        }
    except Exception:
        logger.exception("Prediction failure")
        raise HTTPException(status_code=500, detail="Prediction failed.")


@app.post("/train")
def train(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
):
    _require_api_key(authorization, x_api_key)
    with _model_lock:
        try:
            logger.info("Retraining model...")
            train_model()
            if not load_or_train_model():
                raise RuntimeError("Reload returned False")
            return {"status": "success", "message": "Model retrained and loaded successfully"}
        except Exception:
            logger.exception("Model training failure")
            raise HTTPException(status_code=500, detail="Model retraining failed.")


if __name__ == "__main__":
    import uvicorn

    bind_host = os.getenv("ML_HOST", "127.0.0.1")
    bind_port = int(os.getenv("PORT", "5000"))
    uvicorn.run(app, host=bind_host, port=bind_port)
