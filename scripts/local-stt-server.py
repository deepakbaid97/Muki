"""
Muki Local Offline Speech-to-Text Server (100% local, zero cloud).
Runs faster-whisper on CPU and listens on port 8787 so Android Emulator
(http://10.0.2.2:8787), iOS Simulator, and Web (http://127.0.0.1:8787)
can transcribe recorded audio privately on your own hardware.

Install once:
    pip install faster-whisper python-multipart
Run:
    npm run stt
"""

import os
import tempfile
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

app = FastAPI(title="Muki Local Offline STT", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

_MODEL = None


def get_model():
    global _MODEL
    if _MODEL is None:
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError(
                "faster-whisper is not installed. Run: pip install faster-whisper python-multipart"
            ) from exc
        model_name = os.environ.get("MUKI_WHISPER_MODEL", "base.en")
        print(f"[Muki STT] Loading local Whisper model '{model_name}' (CPU int8)...")
        _MODEL = WhisperModel(model_name, device="cpu", compute_type="int8")
        print("[Muki STT] Model ready.")
    return _MODEL


@app.get("/health")
def health():
    return {"status": "ok", "engine": "faster-whisper-local"}


@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...)):
    suffix = os.path.splitext(file.filename or "audio.m4a")[1] or ".m4a"
    temp_path = None
    try:
        model = get_model()
        data = await file.read()
        if not data:
            raise HTTPException(status_code=400, detail="Empty audio upload")

        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(data)
            temp_path = tmp.name

        segments, info = model.transcribe(temp_path, beam_size=3, vad_filter=True)
        transcript = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
        return {
            "transcript": transcript,
            "language": getattr(info, "language", "en"),
            "confidence": round(float(getattr(info, "language_probability", 0.9)), 2),
        }
    except RuntimeError as err:
        raise HTTPException(status_code=503, detail=str(err))
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


if __name__ == "__main__":
    host = os.environ.get("MUKI_STT_HOST", "0.0.0.0")
    port = int(os.environ.get("MUKI_STT_PORT", "8787"))
    print(f"[Muki STT] Listening locally on http://{host}:{port}")
    uvicorn.run(app, host=host, port=port)
