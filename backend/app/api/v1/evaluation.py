"""Capstone evidence and paired retrieval experiments on a fixed live index."""
import json
import math
import platform
import time
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ConfigDict

from backend.app.services import DocumentService, get_document_service
from eval.leakage import verify_acceptance_lock, DataLeakageError

router = APIRouter(prefix="/evaluation", tags=["Evaluation Benchmarks"])
ROOT = Path(__file__).resolve().parents[4]
RESULTS = ROOT / "eval" / "results"


@router.get("/latest")
def latest():
    """Keep archived fixture results separate from independent acceptance."""
    try:
        lock = verify_acceptance_lock(ROOT / "data/manifest.yaml", ROOT / "data/acceptance.lock")
    except (DataLeakageError, OSError, ValueError, KeyError) as exc:
        lock = {"error": str(exc)}
    fixtures = []
    for doc in lock.get("acceptance_document_ids", []):
        path = ROOT / "data" / "sample_documents" / f"{doc}.pdf"
        if not path.exists() or b"Retrieva AI Placeholder" in path.read_bytes()[:1024]:
            fixtures.append(doc)
    negative = max(RESULTS.glob("negative_*.json"), default=None)
    archive = RESULTS / "acceptance_latest.json"
    old = json.loads(archive.read_bytes()) if archive.exists() else {}
    return {"status": "success", "data": {
        "overall_decision": "HOLD", "acceptance_lock": lock, "missing_sources": fixtures,
        "negative_test_suite": json.loads(negative.read_bytes()) if negative else None,
        "archive": {"timestamp": old.get("evaluation_timestamp_iso"),
                    "scope": "Annotation replay only. No independent PDF extraction or human ratings.",
                    "retrieval": old.get("retrieval_benchmarks"), "parity": old.get("parity_benchmark")},
    }}


class Trial(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    document_id: str
    query: str = Field(min_length=1, max_length=500)
    expected_page: int = Field(ge=1)
    expected_phrase: str = Field(default="", max_length=180)


@router.post("/compare")
def compare(payload: Trial, service: DocumentService = Depends(get_document_service)):
    """Isolate confidence reranking. Never pass the expected page into retrieval."""
    doc = service.documents.get(payload.document_id)
    if not doc or doc.category != "User Upload":
        raise HTTPException(422, "Choose an uploaded PDF, not a reference fixture.")
    if payload.expected_page > doc.pages_count:
        raise HTTPException(422, "The expected page is outside this PDF.")
    if not doc.searchable_pages:
        raise HTTPException(422, "This PDF has no indexed text. Viewer OCR is display-only.")
    engine = service.retriever
    size = len(engine.chunks)
    samples = {"O2": [], "O3": []}
    hits = {}
    for i in range(31):
        for mode in (("O2", "O3") if i % 2 == 0 else ("O3", "O2")):
            start = time.perf_counter_ns()
            ranked = engine.retrieve(payload.query, top_k=3, document_ids=[doc.document_id],
                                     confidence_weighting=mode == "O3")
            elapsed = (time.perf_counter_ns() - start) / 1e6
            if i:
                samples[mode].append(round(elapsed, 5))
            hits[mode] = ranked
    if (engine is not service.retriever or len(engine.chunks) != size
            or doc is not service.documents.get(doc.document_id)):
        raise HTTPException(409, "The index changed during measurement. Please repeat the trial.")
    output = {}
    for mode, times in samples.items():
        rows = []
        for hit in hits[mode]:
            chunk = hit.chunk
            source = service.source_segment(chunk, payload.query)
            answer = " ".join(payload.expected_phrase.casefold().split())
            text = " ".join(chunk.text.casefold().split())
            rows.append({"phrase_found": answer in text if answer else None, "page": chunk.page_number, "chunk": chunk.chunk_id,
                         "segment_id": source.id if source else None, "score": hit.score,
                         "snippet": service.evidence_snippet(chunk, payload.query), "review": chunk.is_degraded or not source,
                         "provenance": source.provenance if source and mode == "O3" else None})
        rank = next((n for n, row in enumerate(rows, 1) if row["page"] == payload.expected_page), None)
        output[mode] = {"results": rows, "page_rank": rank, "samples_ms": times,
                        "failures": 0, **{f"p{p}": sorted(times)[math.ceil(p * len(times) / 100) - 1]
                                         for p in (50, 95, 99)}}
    health = service.get_health_metrics()
    return {"status": "success", "data": {
        "scope": "Exploratory single-query retrieval only. One warmup then 30 alternating trials per mode.",
        "measured_at": datetime.now(timezone.utc).isoformat(), "input": payload.model_dump(),
        "title": doc.title, "sha256": doc.file_hash, "index_size": size,
        "config": health.config_id, "versions": health.model_versions, "python": platform.python_version(),
        "machine": platform.machine(), "processor": platform.processor(), "rss_mb": health.memory_usage_mb,
        "ranking": "0.45 vector + 0.55 word coverage. O3 uses 0.70 relevance + 0.30 confidence.",
        "modes": output,
    }}
