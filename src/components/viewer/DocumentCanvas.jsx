import React, { useState, useEffect, useRef } from 'react';
import { 
  ZoomIn, 
  ZoomOut, 
  RotateCcw, 
  ChevronLeft, 
  ChevronRight, 
  FileText, 
  ShieldAlert,
  Loader2,
  Variable
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Configure PDF.js worker
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker || '/pdf.worker.min.mjs';
}

// PyMuPDF reports unrotated top-left points. PDFPlumber tables already
// use the displayed axes. Clip both corners before converting to CSS.
function projectBox(box, page, type) {
  const rotation = type === 'scan' || type === 'table' ? 0 : page.rotation;
  const swapped = rotation === 90 || rotation === 270;
  const w = swapped ? page.height : page.width;
  const h = swapped ? page.width : page.height;
  const normalized = box.x >= 0 && box.y >= 0 && box.x + box.width <= 1 && box.y + box.height <= 1;
  const sx = normalized ? 1 : w;
  const sy = normalized ? 1 : h;
  let x = box.x / sx, y = box.y / sy, dx = box.width / sx, dy = box.height / sy;
  if (rotation === 90) [x, y, dx, dy] = [1 - y - dy, x, dy, dx];
  if (rotation === 180) [x, y] = [1 - x - dx, 1 - y - dy];
  if (rotation === 270) [x, y, dx, dy] = [y, 1 - x - dx, dy, dx];
  const left = Math.max(0, x), top = Math.max(0, y);
  const width = Math.min(1, x + dx) - left, height = Math.min(1, y + dy) - top;
  if (!(width > 0 && height > 0)) return null;
  return { left: left * 100, top: top * 100, width: width * 100, height: height * 100 };
}

export const DocumentCanvas = ({ 
  document, 
  currentPage = 1, 
  setCurrentPage,
  activeSegmentId, 
  onSelectSegment,
  filterType = 'all',
  setFilterType,
  pdfUrl = null,
  scanKey, scanResult, onScan,
  layoutError,
  layoutReady,
  segments = null
}) => {
  const [zoom, setZoom] = useState(100);
  const [showBoxes, setShowBoxes] = useState(true);
  const [displayWidth, setDisplayWidth] = useState(0);
  const [pdf, setPdf] = useState(null);
  const [rendered, setRendered] = useState(null);
  const [pdfError, setPdfError] = useState(null);
  const canvasRef = useRef(null);
  const scroller = useRef(null);
  const renderKey = `${pdfUrl}/${currentPage}/${zoom}`;
  const pdfLoaded = rendered?.key === renderKey;
  const pageSize = rendered || { width: 800, height: 1100, rotation: 0 };
  const totalPages = pdf?.numPages || document?.pagesCount || document?.pages_count || 1;
  const currentSegments = segments || document?.pages?.find(p => p.pageNumber === currentPage)?.segments || [];
  const hasDocument = Boolean(document);

  useEffect(() => {
    if (!canvasRef.current) return;
    const observer = new ResizeObserver(([entry]) => setDisplayWidth(entry.contentRect.width));
    observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, [hasDocument]);

  useEffect(() => {
    if (!activeSegmentId || (!pdfLoaded && pdfUrl)) return;
    const selected = scroller.current?.querySelector('button[aria-pressed="true"]');
    if (selected) selected.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [activeSegmentId, pdfLoaded, pdfUrl, currentSegments.length]);

  // Load the binary once per document, even when zooming or changing pages.
  useEffect(() => {
    if (!pdfUrl || !hasDocument) return;
    let active = true;
    const task = pdfjsLib.getDocument({ url: pdfUrl });
    task.promise.then(value => {
      if (active) setPdf(value);
    }).catch(error => {
      if (active) setPdfError(error.message);
    });
    return () => {
      active = false;
      task.destroy();
    };
  }, [pdfUrl, hasDocument]);

  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [currentPage, pdfUrl]);

  useEffect(() => {
    if (!pdf || !canvasRef.current) return;
    let active = true;
    let task;
    async function draw() {
      setPdfError(null);
      const page = await pdf.getPage(currentPage);
      if (!active) return;
      const base = page.getViewport({ scale: 1 });
      const resolution = Math.min(2, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: Math.min(3600 / Math.max(base.width, base.height), Math.max(1500, 8 * zoom * resolution) / base.width) });
      const canvas = canvasRef.current;
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
      await task.promise;
      if (active) setRendered({ key: renderKey, width: base.width, height: base.height, rotation: base.rotation });
    }
    draw().catch(error => {
      if (active) setPdfError(error.message);
    });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [pdf, currentPage, zoom, renderKey]);

  useEffect(() => {
    if (!scanKey || scanResult || !pdfLoaded) return;
    let active = true;
    import('../../services/scanRegions').then(async ({ scanRegions }) => {
      if (!active) return;
      const regions = await scanRegions(scanKey, currentPage, canvasRef.current);
      if (active) onScan({ key: scanKey, segments: regions });
    }).catch(() => {
      if (active) onScan({ key: scanKey, error: true });
    });
    return () => { active = false; };
  }, [scanKey, scanResult, pdfLoaded, currentPage, onScan]);

  if (!document) {
    return (
      <div className="w-full h-96 bg-white border border-slate-200 rounded-2xl flex flex-col items-center justify-center p-8 text-center text-slate-500">
        <FileText className="w-12 h-12 text-slate-300 mb-3" />
        <h3 className="text-sm font-bold text-slate-700">No Document Selected</h3>
        <p className="text-xs text-slate-400 mt-1 max-w-sm">
          Select a processed document to view interactive spatial regions and bounding box overlays.
        </p>
      </div>
    );
  }

  const boxes = currentSegments.map(segment =>
    segment.bbox && projectBox(segment.bbox, pageSize, segment.scanned ? 'scan' : segment.type));
  const handleZoomIn = () => setZoom(prev => Math.min(150, prev + 10));
  const handleZoomOut = () => setZoom(prev => Math.max(70, prev - 10));
  const handleResetZoom = () => setZoom(100);

  // Filter button types including formula
  const filterOptions = ['all', 'heading', 'text', 'table', 'formula', 'figure'];

  const getBBoxColorClasses = (type, isSelected) => {
    switch (type) {
      case 'heading':
        return isSelected 
          ? 'border-rose-900 bg-rose-900/20 ring-4 ring-rose-900/40 z-30' 
          : 'border-rose-900 bg-rose-900/10 hover:ring-2 hover:ring-rose-900/30 z-10';
      case 'table':
        return isSelected 
          ? 'border-emerald-600 bg-emerald-500/20 ring-4 ring-emerald-500/40 z-30' 
          : 'border-emerald-600 bg-emerald-500/10 hover:ring-2 hover:ring-emerald-500/30 z-10';
      case 'formula':
        return isSelected 
          ? 'border-purple-600 bg-purple-500/25 ring-4 ring-purple-600/40 z-30' 
          : 'border-purple-600 bg-purple-500/15 hover:ring-2 hover:ring-purple-600/30 z-10';
      case 'figure':
        return isSelected 
          ? 'border-amber-600 bg-amber-500/20 ring-4 ring-amber-500/40 z-30' 
          : 'border-amber-600 bg-amber-500/10 hover:ring-2 hover:ring-amber-500/30 z-10';
      default:
        return isSelected 
          ? 'border-blue-600 bg-blue-500/20 ring-4 ring-blue-500/40 z-30' 
          : 'border-blue-600 bg-blue-500/10 hover:ring-2 hover:ring-blue-500/30 z-10';
    }
  };

  const getBadgeBg = (type) => {
    switch (type) {
      case 'heading': return 'bg-rose-900 text-white';
      case 'table': return 'bg-emerald-700 text-white';
      case 'formula': return 'bg-purple-700 text-white';
      case 'figure': return 'bg-amber-600 text-white';
      default: return 'bg-blue-700 text-white';
    }
  };

  return (
    <div className="bg-slate-100/90 border border-slate-200 rounded-2xl p-4 flex flex-col h-full shadow-xs space-y-3">
      {/* Top Toolbar Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200/90 shadow-xs">
        {/* Filter BBoxes including formula */}
        <div className="flex items-center space-x-1 overflow-x-auto">
          <span className="text-xs font-bold text-slate-400 mr-2">Boxes</span>
          {filterOptions.map((type) => (
            <button
              key={type}
              onClick={() => { setFilterType(type); setShowBoxes(true); }}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold capitalize transition-all ${
                filterType === type 
                  ? type === 'formula' ? 'bg-purple-700 text-white shadow-xs' : 'bg-rose-900 text-white shadow-xs' 
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {type === 'formula' ? 'Formula (LaTeX)' : type}
            </button>
          ))}
        </div>

        <button type="button" aria-pressed={showBoxes} onClick={() => setShowBoxes(value => !value)}
          className="rounded-lg px-3 py-1.5 text-xs font-bold bg-slate-900 text-white hover:bg-rose-900">
          {showBoxes ? 'Hide' : 'Show'} boxes ({currentSegments.length})
        </button>
        {/* Center: Page Navigation */}
        <div className="flex items-center space-x-2">
          <button
            onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
            disabled={currentPage <= 1}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg text-slate-700 transition-colors cursor-pointer disabled:cursor-not-allowed"
            title="Previous Page"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span className="text-xs font-bold text-slate-800 font-mono">
            Page {currentPage} of {totalPages}
          </span>

          <button
            onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage >= totalPages}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg text-slate-700 transition-colors cursor-pointer disabled:cursor-not-allowed"
            title="Next Page"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Right: Zoom Controls */}
        <div className="flex items-center space-x-2">
          <button 
            onClick={handleZoomOut}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 transition-colors cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono font-bold text-slate-800 w-12 text-center">{zoom}%</span>
          <button 
            onClick={handleZoomIn}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 transition-colors cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button 
            onClick={handleResetZoom}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 transition-colors cursor-pointer"
            title="Reset Zoom"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Page Thumbnails Selector Strip */}
      <div className="flex items-center space-x-2 overflow-x-auto bg-white p-2 rounded-xl border border-slate-200/80">
        <span className="text-[11px] font-bold text-slate-400 px-2 uppercase tracking-wider">Pages:</span>
        {Array.from({ length: totalPages }).map((_, i) => {
          const pageNum = i + 1;
          const isActive = pageNum === currentPage;
          return (
            <button
              key={pageNum}
              onClick={() => setCurrentPage(pageNum)}
              className={`px-3 py-1 rounded-lg text-xs font-bold font-mono transition-all flex items-center space-x-1 ${
                isActive 
                  ? 'bg-rose-900 text-white shadow-xs' 
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>Page {pageNum}</span>
            </button>
          );
        })}
      </div>

      {layoutError && <p role="alert" className="text-sm text-rose-900">Could not load regions. {layoutError}</p>}
      {pdfLoaded && scanKey && (
        <p role="status" className="text-xs text-slate-600">
          {!scanResult ? 'Finding text in this scan locally...'
            : scanResult.error ? 'Text recognition unavailable. Showing original regions.'
            : scanResult.segments.length ? 'Scanned page | English OCR | Check the highlighted text against the original.'
            : 'No readable English text detected in this image.'}
        </p>
      )}
      {pdfLoaded && !scanKey && layoutReady && !layoutError && !currentSegments.length && (
        <p className="text-xs text-slate-600">No regions detected on this page.</p>
      )}
      <div ref={scroller} className="flex-1 overflow-auto min-h-80 p-3 bg-slate-200/70 rounded-xl border border-slate-300/80">
        {pdfUrl && !pdfLoaded && (
          <div className="flex items-center justify-center gap-2 p-6 text-sm text-rose-900" role="status">
            {pdfError ? <>PDF unavailable. {pdfError} <a className="underline" href={pdfUrl}>Open file</a></>
              : <><Loader2 className="w-5 h-5 animate-spin" /> Rendering page {currentPage}...</>}
          </div>
        )}
        <div className="relative mx-auto bg-white shadow-lg overflow-hidden"
          style={{ width: `${zoom}%`, maxWidth: 8 * zoom, aspectRatio: pageSize.width / pageSize.height }}>
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" hidden={!pdfLoaded} />
          {showBoxes && (!pdfUrl || pdfLoaded) && (
          <div className="absolute inset-0 pointer-events-none">
            {currentSegments.map((segment, index) => {
              const isSelected = activeSegmentId === segment.id;
              const isFilteredOut = filterType !== 'all' && segment.type !== filterType;

              if (isFilteredOut) return null;

              const isDegraded = segment.isDegraded || segment.is_degraded;
              const readingOrder = segment.readingOrder ?? segment.reading_order ?? index + 1;
              const colorClasses = getBBoxColorClasses(segment.type, isSelected);
              const badgeBg = getBadgeBg(segment.type);

              const rect = boxes[index];
              if (!rect) return null;
              const { left, top, width, height } = rect;
              // Move tags into the margin when the line above is too close.
              const unit = displayWidth / 100;
              const crowded = boxes.some(other => other && other !== rect &&
                other.top < top && (top - other.top - other.height) * unit * pageSize.height / pageSize.width < 14 &&
                other.left < left + width && other.left + other.width > left);
              const margin = (isDegraded ? 110 : 90);
              const tagPosition = crowded && left * unit > margin ? 'right-full mr-1 top-0'
                : crowded && (100 - left - width) * unit > margin ? 'left-full ml-1 top-0'
                : `${top < 2 ? 'top-0' : '-top-3.5'} ${left > 82 ? 'right-0' : 'left-0'}`;
              const compact = crowded && !tagPosition.includes('full') && !isSelected;

              return (
                <button
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`Region ${readingOrder}, ${segment.type}`}
                  key={segment.id || index}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSegment(segment.id);
                  }}
                  className={`absolute pointer-events-auto border-2 rounded-md cursor-pointer transition-colors group hover:z-40 focus-visible:z-40 ${colorClasses}`}
                  style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
                  title={`[#${readingOrder}] ${segment.type}: ${segment.label || segment.text?.substring(0, 30)}`}
                >
                  {!pdfUrl && <span className="block text-left overflow-hidden h-full text-xs p-1">{segment.text}</span>}
                  {/* Floating Tag Badge with Reading Order & Type */}
                  <div className={`absolute ${tagPosition} z-40 flex items-center gap-0.5 pointer-events-none`}>
                    <span className="text-[9px] font-mono font-extrabold bg-slate-950 text-white px-1.5 py-0.5 rounded">
                      #{readingOrder}
                    </span>
                    <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase tracking-wide ${compact ? 'hidden group-hover:flex group-focus-visible:flex' : 'flex'} items-center gap-1 ${badgeBg}`}>
                      {segment.type === 'formula' && <Variable className="w-2.5 h-2.5" />}
                      {segment.type}
                    </span>
                    {isDegraded && (
                      <span className="bg-red-600 text-white text-[9px] px-1 py-0.5 rounded font-bold flex items-center">
                        <ShieldAlert className="w-2.5 h-2.5" />
                      </span>
                    )}
                  </div>

                  {/* Hover tooltip for quick spatial telemetry */}
                  <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute top-full right-0 bg-slate-950/90 text-white text-[9px] font-mono px-1.5 py-0.5 rounded pointer-events-none z-50">
                    Conf: {segment.calibratedConfidence ? `${(segment.calibratedConfidence * 100).toFixed(0)}%` : `${((segment.confidence ?? 0) * 100).toFixed(0)}%`}
                  </div>
                </button>
              );
            })}
          </div>)}
        </div>
      </div>
    </div>
  );
};
