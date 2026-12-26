import hmac
import logging
import os
import threading
import time
import joblib
import numpy as np
import sklearn
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from train_model import train_model

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("sentinelflow.ml")

app = FastAPI(title="Sentinel AI - Anomaly Detection Engine")

FEATURE_NAMES = [
    "trafficVolume",
    "requestRate",
    "tcp_syn_ratio",
    "udp_ratio",
    "http_ratio",
    "ip_entropy",
]


class TrafficFeatures(BaseModel):
    trafficVolume: float = Field(ge=0, le=1_000_000, allow_inf_nan=False)
    requestRate: float = Field(ge=0, le=100_000_000, allow_inf_nan=False)
    tcp_syn_ratio: float = Field(ge=0, le=1, allow_inf_nan=False)
    udp_ratio: float = Field(ge=0, le=1, allow_inf_nan=False)
    http_ratio: float = Field(ge=0, le=1, allow_inf_nan=False)
    ip_entropy: float = Field(ge=0, le=32, allow_inf_nan=False)


MODEL_PATH = os.path.join(os.path.dirname(__file__), "model.joblib")
_model_lock = threading.RLock()
_started_at = time.time()
model = None
_model_meta: dict = {
    "algorithm": "IsolationForest",
    "dataset_source": "synthetic_baseline",
    "dataset_note": (
        "Trained on synthetic normal (n=2000) and multi-vector DDoS (n=250) uniform distributions "
        "in train_model.py. Not yet validated on labeled real-world packet traces (e.g. CIC-DDoS2019)."
    ),
    "feature_names": FEATURE_NAMES,
    "n_estimators": 150,
    "max_samples": 256,
    "contamination": round(250 / 2250, 4),
    "random_state": 42,
    "sklearn_version": sklearn.__version__,
    "inference_mode": "single_pass_numpy",
    "last_loaded_at": None,
}


def _require_api_key(authorization: str | None, x_api_key: str | None):
    expected = os.getenv("ML_API_KEY", "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="ML_API_KEY must be configured for protected endpoints.")
    provided = (x_api_key or "").strip()
    if not provided and authorization:
        scheme, _, value = authorization.partition(" ")
        if scheme.lower() == "bearer":
            provided = value.strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


def _extract_feature_matrix(features: TrafficFeatures) -> np.ndarray:
    return np.array(
        [[
            features.trafficVolume,
            features.requestRate,
            features.tcp_syn_ratio,
            features.udp_ratio,
            features.http_ratio,
            features.ip_entropy,
        ]],
        dtype=np.float64,
    )


def _score_single_pass(clf, matrix: np.ndarray) -> tuple[bool, float, float]:
    """Single-pass Isolation Forest scoring (avoids Pandas DataFrame and duplicate tree traversal)."""
    # Strip feature-name warnings cleanly when calling numpy array against a fitted sklearn model
    old_names = getattr(clf, "feature_names_in_", None)
    if old_names is not None:
        # Use a fast lightweight wrapper call avoiding DataFrame construction
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            decision_val = float(clf.decision_function(matrix)[0])
    else:
        decision_val = float(clf.decision_function(matrix)[0])

    # In sklearn IsolationForest, decision_function < 0 is equivalent to predict() == -1
    is_anomaly = decision_val < 0.0
    anomaly_score = float(1.0 / (1.0 + np.exp(np.clip(decision_val * 10.0, -60.0, 60.0))))
    return is_anomaly, anomaly_score, decision_val


def load_or_train_model():
    global model
    with _model_lock:
        if os.path.exists(MODEL_PATH):
            try:
                loaded = joblib.load(MODEL_PATH)
                model = loaded
                _model_meta["n_estimators"] = int(getattr(loaded, "n_estimators", 150))
                _model_meta["max_samples"] = getattr(loaded, "max_samples", 256)
                _model_meta["contamination"] = getattr(loaded, "contamination", round(250 / 2250, 4))
                _model_meta["sklearn_version"] = sklearn.__version__
                _model_meta["last_loaded_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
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
                loaded = joblib.load(MODEL_PATH)
                model = loaded
                _model_meta["sklearn_version"] = sklearn.__version__
                _model_meta["last_loaded_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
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
        "status": "healthy" if model is not None else "degraded",
        "model_loaded": model is not None,
        "uptime_sec": round(time.time() - _started_at, 1),
        "inference_mode": "single_pass_numpy",
    }


@app.get("/model-info")
def model_info():
    return {
        "model_loaded": model is not None,
        **_model_meta,
    }


@app.post("/predict")
def predict(
    features: TrafficFeatures,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
):
    if os.getenv("REQUIRE_ML_API_KEY", "").strip().lower() == "true":
        _require_api_key(authorization, x_api_key)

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
        matrix = _extract_feature_matrix(features)
        is_anomaly, anomaly_score, decision_val = _score_single_pass(current, matrix)

        return {
            "anomaly": is_anomaly,
            "score": round(anomaly_score, 4),
            "details": {
                "classification": "anomaly" if is_anomaly else "normal",
                "decision_value": round(decision_val, 4),
                "inference_mode": "single_pass_numpy",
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
            stats = train_model()
            if not load_or_train_model():
                raise RuntimeError("Reload returned False")
            return {
                "status": "success",
                "message": "Model retrained and loaded successfully",
                "training_stats": stats,
            }
        except Exception:
            logger.exception("Model training failure")
            raise HTTPException(status_code=500, detail="Model retraining failed.")


if __name__ == "__main__":
    import uvicorn

    bind_host = os.getenv("ML_HOST", "127.0.0.1")
    bind_port = int(os.getenv("PORT", "5000"))
    uvicorn.run(app, host=bind_host, port=bind_port)
