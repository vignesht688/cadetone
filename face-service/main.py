"""
NCC OD Form Generator - Face Processing Service (Python + FastAPI)
Phase 1 skeleton. Detection, quality checks, and licensed embedding recognition
will be implemented in Phases 4 and 10.
"""

from fastapi import FastAPI

app = FastAPI(
    title="NCC OD Face Service",
    version="0.1.0",
    description="Face detection, quality checks, and embedding comparison service.",
)


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "ncc-od-face-service", "phase": 1}
