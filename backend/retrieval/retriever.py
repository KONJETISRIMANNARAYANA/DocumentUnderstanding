"""Retriever interfaces and FAISS-backed dense index implementation."""

import re
from collections import defaultdict
from abc import ABC, abstractmethod
from threading import RLock
from typing import List, Optional

import faiss
import numpy as np

from backend.retrieval.embedding import BaseEmbedding, DenseDeterministicEmbedding
from backend.retrieval.schema import Chunk, RetrievalResult


class BaseRetriever(ABC):
    """Abstract interface for document retrievers."""

    @abstractmethod
    def index(self, chunks: List[Chunk]) -> None:
        """Index a collection of chunks."""
        pass

    @abstractmethod
    def retrieve(
        self,
        query: str,
        top_k: int = 5,
        document_ids: Optional[List[str]] = None,
    ) -> List[RetrievalResult]:
        """Retrieve top_k chunks relevant to the query."""
        pass


class FaissRetriever(BaseRetriever):
    """High-performance dense retriever powered by FAISS and L2-normalized vector embeddings."""

    def __init__(
        self,
        embedding_model: Optional[BaseEmbedding] = None,
        use_confidence_weighting: bool = False,
    ) -> None:
        self._lock = RLock()
        self.embedding = embedding_model or DenseDeterministicEmbedding(dimension=128)
        self.use_confidence_weighting = use_confidence_weighting
        self.index_faiss: Optional[faiss.IndexFlatIP] = None
        self.chunks: List[Chunk] = []
        self._postings = defaultdict(list)

    def _add_terms(self, chunks, offset):
        for idx, chunk in enumerate(chunks, offset):
            for term in set(re.findall(r"\w+", chunk.text.casefold())):
                self._postings[term].append(idx)

    @staticmethod
    def query_terms(query):
        stop = {"a", "the", "is", "of", "to", "and", "for", "was", "on", "in", "how", "what",
                "where", "which", "with", "are", "does", "do", "an", "this", "from", "that"}
        return set(re.findall(r"\w+", query.casefold())) - stop

    def index(self, chunks: List[Chunk]) -> None:
        """Build FAISS inner-product index over normalized chunk embeddings."""
        fresh = faiss.IndexFlatIP(self.embedding.dimension)
        if chunks:
            fresh.add(np.ascontiguousarray(self.embedding.embed_texts([c.text for c in chunks]), dtype=np.float32))
        with self._lock:
            self.index_faiss = fresh
            self.chunks = list(chunks)
            self._postings.clear()
            self._add_terms(chunks, 0)

    def append(self, chunks: List[Chunk]) -> None:
        """Embed only new chunks. Keep searches available during projection."""
        if not chunks:
            return
        vectors = self.embedding.embed_texts([c.text for c in chunks])
        with self._lock:
            if self.index_faiss is None:
                self.index_faiss = faiss.IndexFlatIP(self.embedding.dimension)
            self.index_faiss.add(np.ascontiguousarray(vectors, dtype=np.float32))
            self._add_terms(chunks, len(self.chunks))
            self.chunks.extend(chunks)

    def remove_document(self, document_id: str) -> None:
        """IndexFlat compacts remaining vectors in the original order."""
        with self._lock:
            ids = [i for i, c in enumerate(self.chunks) if c.source_doc_id == document_id]
            if ids and self.index_faiss is not None:
                self.index_faiss.remove_ids(np.asarray(ids, dtype=np.int64))
                self.chunks = [c for c in self.chunks if c.source_doc_id != document_id]
                self._postings.clear()
                self._add_terms(self.chunks, 0)

    def retrieve(
        self,
        query: str,
        top_k: int = 5,
        document_ids: Optional[List[str]] = None,
        *,
        confidence_weighting: Optional[bool] = None,
        chunk_types: Optional[set[str]] = None,
    ) -> List[RetrievalResult]:
        """Search FAISS index and return ranked RetrievalResult instances."""
        with self._lock:
            if not self.chunks or self.index_faiss is None or self.index_faiss.ntotal == 0:
                return []

            doc_filter = None
            if document_ids:
                doc_filter = {d for d in document_ids if d and d.lower() != "all"}
                if not doc_filter:
                    doc_filter = None

            weighted = self.use_confidence_weighting if confidence_weighting is None else confidence_weighting
            # Long tables can have low dense similarity even for an exact cell match.
            # Score exact token coverage across the whole index before selection.
            count = len(self.chunks)
            query_vec = np.ascontiguousarray(self.embedding.embed_query(query), dtype=np.float32)
            scores, indices = self.index_faiss.search(query_vec, count)
            values = np.empty(count, dtype=np.float32)
            values[indices[0]] = scores[0]
            terms = self.query_terms(query)
            if terms:
                overlap = np.zeros(count, dtype=np.float32)
                for term in terms:
                    ids = self._postings.get(term)
                    if ids:
                        overlap[ids] += 1
                values = 0.45 * values + 0.55 * overlap / len(terms)
            candidates = []
            for idx in np.argsort(-values, kind="stable"):
                chunk = self.chunks[idx]
                if doc_filter and chunk.source_doc_id not in doc_filter:
                    continue
                if chunk_types and chunk.chunk_type not in chunk_types:
                    continue
                value = float(values[idx])
                if weighted:
                    conf = chunk.calibrated_confidence if chunk.calibrated_confidence is not None else chunk.raw_confidence
                    value = 0.70 * value + 0.30 * (min(conf, 0.4) if chunk.is_degraded else conf)
                candidates.append((value, chunk))
                if len(candidates) >= max(25, top_k * 4):
                    break
            candidates.sort(key=lambda pair: pair[0], reverse=True)
            return [RetrievalResult(chunk=chunk, score=round(value, 4), rank=rank)
                    for rank, (value, chunk) in enumerate(candidates[:top_k], 1)]
