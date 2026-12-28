# AIML-59 review guide

## Five-minute demonstration

1. Launch Retrieva AI from the desktop. Open **Documents Library**. Use a user upload for the demonstration. The five reference entries are rendered from annotation JSON and have no authentic PDF source in this bundle.
2. Open the seven-page vocabulary PDF. On page 1 choose the table in **Reading order**. Check the grid against the page, then open **Provenance** to see the source digest, extractor version and configuration. Show a formula and two-column page from a separate report. A confidence estimate is a model signal. Extraction accuracy requires independently labelled examples.
3. In **Evaluation & KPIs** select the vocabulary file. Ask *What is the synonym of ubiquitous?* Enter page **1** and phrase **Omnipresent**. Run the comparison and open the candidate result. The table on page 1 should be selected. Back returns to the trial. Export the JSON before leaving the session.
4. Repeat with *Ubiquitous*. The word occurs in both synonym and antonym lists. Review missed pages and incorrect answers alongside successful ones. The recorded [local trials](../reports/local_retrieval_trial.json) include this failure. These are development examples chosen after inspecting the document.
5. Expand the AC-2 cases to show the trigger, observed result, degraded behavior and recovery time. Demonstrate **Settings** recovery with no upload in progress. Reloading the same problematic source may retain its review flag.

## What the measurements establish

The current comparison is a confidence ablation. Both modes use a shared structured index and the same question. Relevance combines 45% hashed vector similarity with 55% query word coverage. O3 reranks candidates using 70% relevance and 30% confidence. Degraded confidence is capped at 0.40. This is a local lexical and subword model. Scores do not measure factual correctness. Expected phrases use case-insensitive substring matching after whitespace normalization. The expected page and phrase never enter the ranker.

The timer covers embedding, filtered FAISS lookup and ranking. It excludes PDF parsing, rendering, OCR, HTTP and source formatting. Each mode warms up once and runs 30 measured searches in alternating order using a monotonic clock. Percentiles use nearest ranks. A failed request stops the trial. RSS is a process snapshot. Single-question timings and phrase matches cannot establish end-to-end gains. Tables use first-row headers. Formula recognition uses text heuristics. English OCR runs in the viewer only. Exported evidence includes document names and excerpts. Keep it local unless sharing is authorized.

## Repeatable checks

From the inner project directory on this Windows installation, run the following in PowerShell. Use a disposable project copy with no personal uploads for tests that ingest fixtures.

```powershell
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe -m pytest tests/test_capstone.py tests/test_eval.py tests/test_config.py tests/test_api.py tests/test_api_integration.py tests/test_multi_document.py tests/test_retrieval.py tests/negative tests/test_provenance.py tests/test_reading_order.py tests/test_leakage.py tests/test_oracle_metrics.py -q
```

The local Python 3.12 environment uses the pinned application requirements except the alternate Docling extractor. The Docling test module is outside this run. The API provides GET /api/v1/evaluation/latest and POST /api/v1/evaluation/compare. The latter takes document_id, query, expected_page and optional expected_phrase. The five failure cases can be repeated with `python -m pytest tests/negative/test_negative_suite.py` in the environment. The newest negative report is loaded from eval/results. The legacy acceptance command writes replay files and returns code 2 for HOLD. Preserve the original reports and frozen partition.

## Before independent acceptance

- **AC-1 and AC-3.** Obtain authorized original documents and a new independently controlled evaluation set if the old source material is unavailable. Record permissions, custodian, source URL, access date, sample IDs, hashes, transformations and exclusions. Keep related pages, versions and derived files in the same partition. Freeze labels, questions and thresholds before fitting. Reserve rare, multi-column, table, formula and critical conditions separately.
- **KPI-1 and KPI-2.** Compare reading-order pairs and table structure against independent annotations. Require a 3-point improvement or at most a 1-point loss with at least 20% resource savings. Report 95% intervals by document and condition.
- **KPI-3.** Before O2, freeze a five-criterion rubric with anchors at 0, 50, 80 and 100. Have two independent people rate blinded outputs for correctness, source support, structure, order and confidence handling. Retain individual ratings and report agreement. Require at least 80 and a gain of 5 points.
- **KPI-4 and KPI-5.** Predefine critical misses and the cross-condition gap. Report both with counts and intervals. Each must be at most 80% of O2 with no critical condition worse.
- **AC-2 and AC-4.** Keep all five failure and recovery records. Benchmark both pipelines with identical hardware, workload, versions and memory budget. Include failures, p50/p95/p99 and peak memory. KPI-6 requires p95 at most 80% of O2 at equal or better quality.
- A reviewer must assess the evidence and residual risks. The current dashboard intentionally holds acceptance until the independent protocol is implemented and verified. Earlier automatic PASS claims are historical.
