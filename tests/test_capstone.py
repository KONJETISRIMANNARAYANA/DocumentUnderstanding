"""Checks for paired retrieval and the source-to-viewer evidence path."""
import pymupdf
from backend.retrieval import FaissRetriever
from backend.retrieval.schema import Chunk


def test_filters_apply_before_top_k():
    engine = FaissRetriever()
    chunks = [Chunk(chunk_id=str(i), text="repeat", source_doc_id="other") for i in range(40)]
    chunks.append(Chunk(chunk_id="last", text="different", source_doc_id="selected"))
    engine.index(chunks)
    assert engine.retrieve("repeat", 1, ["selected"])[0].chunk.chunk_id == "last"


def test_placeholder_evidence_cannot_certify_acceptance(client):
    data = client.get("/api/v1/evaluation/latest").json()["data"]
    assert data["overall_decision"] == "HOLD"
    assert set(data["missing_sources"]) == {"doc-003", "doc-004", "doc-008"}


def test_page_source_and_paired_trials(client):
    with pymupdf.open() as doc:
        for line in ["The first page discusses umbrellas.", "Zirconium alloy sample number 357"]:
            doc.new_page().insert_text((70, 120), line)
        response = client.post("/api/v1/documents/upload", files={"file": ("paired.pdf", doc.tobytes())})
    summary = response.json()["data"]
    doc_id = summary["document_id"]
    try:
        assert summary["searchable_pages"] == 2 and summary["parsing_accuracy"] is None
        query = {"document_id": doc_id, "query": "Zirconium alloy sample number 357"}
        hit = client.post("/api/v1/search", json=query).json()["data"][0]
        assert hit["page_number"] == 2 and "umbrellas" not in hit["query_match_snippet"]
        seg = client.get(f"/api/v1/documents/{doc_id}/pages/2").json()["data"][0]
        assert hit["segment_id"] == seg["id"] and hit["bounding_region"] == seg["bbox"]
        assert hit["reading_order"] == seg["reading_order"]
        assert hit["provenance"]["source_file_hash"] == summary["file_hash"]
        assert hit["provenance"]["extractor_name"] != "UnknownExtractor"
        endpoint = "/api/v1/evaluation/compare"
        for expected in (1, 2):
            result = client.post(endpoint, json={**query, "expected_page": expected, "expected_phrase": "ZIRCONIUM alloy"}).json()["data"]
            for run in result["modes"].values():
                assert len(run["samples_ms"]) == 30
                assert run["p50"] <= run["p95"] <= run["p99"]
                assert run["results"][0]["page"] == 2
                assert run["results"][0]["phrase_found"] is True
                assert run["page_rank"] == (1 if expected == 2 else 2)
        assert client.post(endpoint, json={**query, "expected_page": 3}).status_code == 422
    finally:
        client.delete(f"/api/v1/documents/{doc_id}")


def test_exact_table_terms_survive_dense_distractors_and_deletion():
    engine = FaissRetriever(use_confidence_weighting=True)
    noise = [Chunk(chunk_id=str(i), text="machine operator", source_doc_id="other") for i in range(70)]
    table = Chunk(chunk_id="t", source_doc_id="report", chunk_type="structured_table",
                  text=("other | words\n" * 100) + "zirconium | crucible")
    engine.index(noise)
    engine.append([table])
    for action in (lambda: None, lambda: engine.remove_document("other")):
        action()
        assert engine.retrieve("zirconium crucible", 1)[0].chunk.chunk_id == "t"
