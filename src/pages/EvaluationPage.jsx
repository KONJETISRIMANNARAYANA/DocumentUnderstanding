import React, { useEffect, useState } from 'react';
import { Download, FlaskConical, ArrowUpRight } from 'lucide-react';
import { api, isDemoMode } from '../services/api';

const contract = [
  ['Reading-order accuracy', '+3 percentage points, or within 1 point with at least 20% resource savings', 'Paired order labels and 95% intervals'],
  ['Table structure fidelity', '+0.03, or within 0.01 with at least 20% resource savings', 'Cell structure labels and 95% intervals'],
  ['Downstream retrieval', 'At least 80/100 and 5 points above O2', 'Frozen five-criterion rubric, two independent raters and agreement'],
  ['Critical-scene failure rate', 'At most 80% of O2 with no worse critical condition', 'Failures by condition and 95% intervals'],
  ['Cross-condition gap', 'At most 80% of O2 with no worse critical condition', 'Comparable scene groups and 95% intervals'],
  ['Inference latency p95', 'At most 80% of O2 at equal or better quality', '30+ warm trials per condition, p50/p95/p99 and failures'],
];
const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4';
const field = 'mt-1 block w-full rounded-lg border border-slate-300 p-2.5 text-sm font-normal bg-white';
const action = 'inline-flex items-center gap-2 px-4 py-2.5 bg-rose-900 hover:bg-rose-950 text-white rounded-lg text-xs font-bold disabled:opacity-50';

function download(data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'retrieva-evidence-' + Date.now() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EvaluationPage({ trial, setTrial, openSource, setActiveTab }) {
  const [report, setReport] = useState(null);
  const [docs, setDocs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [docId, setDocId] = useState(trial?.input.document_id || '');
  const demo = isDemoMode();

  useEffect(() => {
    if (demo) return;
    let active = true;
    Promise.all([api.getEvaluationReport(), api.listDocuments()]).then(([data, documents]) => {
      if (!active) return;
      setReport(data);
      const uploads = documents.filter(d => d.category === 'User Upload');
      setDocs(uploads);
      setDocId(id => uploads.some(d => d.id === id) ? id : uploads.find(d => d.searchablePages)?.id || '');
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [demo]);

  const selected = docs.find(d => d.id === docId);
  const suite = report?.negative_test_suite;
  const lock = report?.acceptance_lock;
  const run = async event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setTrial(null);
    try {
      setTrial(await api.compareRetrieval({ document_id: docId, query: values.get('query').trim(),
        expected_page: Number(values.get('page')), expected_phrase: values.get('phrase').trim() }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  if (demo) return <p className={card}>Turn off demo mode to evaluate real uploads.</p>;
  return <main className="max-w-7xl mx-auto space-y-5 text-sm text-slate-700">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight text-slate-950">Retrieval evaluation</h2>
        <p className="text-slate-500 mt-1">AIML-59 / Layout, tables and reading order</p>
      </div>
      <button className={action} disabled={!report || busy} onClick={() => download({report, trial, contract})}>
        <Download size={16}/> Export evidence JSON
      </button>
    </header>
    {error && <p role="alert" className="text-rose-900 bg-rose-50 p-3 rounded-xl">{error}</p>}
    {!report && !error && <p>Loading evidence...</p>}
    {report && <>
      <section className={card}>
        <h3 className="flex items-center gap-2 font-bold text-base text-slate-950"><FlaskConical size={19}/> Compare one question on the same PDF</h3>
        <p>Choose a question with a known source page. Both runs use the same structured chunks. O2 combines word matches and vector similarity. O3 adds confidence weighting and shows source provenance.</p>
        {!docs.length ? <button className={action} onClick={() => setActiveTab('upload')}>Upload a PDF</button> :
        <form onSubmit={run} className="space-y-3">
          <label className="block text-xs font-bold">Uploaded PDF
            <select className={field} value={docId} required onChange={e => setDocId(e.target.value)}>
              <option value="">Choose a searchable PDF</option>
              {docs.map(d => <option key={d.id} value={d.id} disabled={!d.searchablePages}>{d.title} ({d.searchablePages}/{d.pagesCount} pages indexed)</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-48 text-xs font-bold">Question
              <input className={field} name="query" maxLength={500} required defaultValue={trial?.input.query} placeholder="Enter a question answered by this PDF"/>
            </label>
            <label className="flex-1 min-w-44 text-xs font-bold">Expected phrase (optional)
              <input className={field} name="phrase" maxLength={180} defaultValue={trial?.input.expected_phrase} placeholder="Exact text to check"/>
            </label>
            <label className="w-32 text-xs font-bold">Expected page
              <input className={field} name="page" type="number" min={1} max={selected?.pagesCount} required defaultValue={trial?.input.expected_page || 1}/>
            </label>
            <button className={action} disabled={busy || !selected?.searchablePages}>{busy ? 'Measuring...' : 'Run comparison'}</button>
          </div>
        </form>}
        <p className="text-xs text-slate-500">One warmup and 30 timed searches per mode, alternating the order. Expected page and phrase are used only for scoring. Page matches alone cannot establish answer correctness.</p>
      </section>
      {trial && <section className={card}>
        <h3 className="font-bold break-words">Last trial / {trial.title} / page {trial.input.expected_page}</h3>
        <p>{trial.input.query} {trial.input.expected_phrase && " / Expected phrase: " + trial.input.expected_phrase}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {Object.entries(trial.modes).map(([mode, run]) => <div key={mode} className="rounded-xl bg-slate-50 p-4 space-y-3 min-w-0">
            <div className="flex justify-between font-bold"><span>{mode} / {mode === 'O2' ? 'Reference' : 'Candidate'}</span>
              <span className={run.page_rank ? 'text-emerald-800' : 'text-rose-800'}>{run.page_rank ? 'Page at rank ' + run.page_rank : 'Page missed'}</span>
            </div>
            <div className="flex flex-wrap gap-3 font-mono text-xs">{['p50','p95','p99'].map(k => <span key={k}>{k} {run[k].toFixed(2)} ms</span>)}<span>{run.failures} errors</span></div>
            {run.results.map((row,i) => <button key={row.chunk} disabled={!row.segment_id || !docs.some(d => d.id === trial.input.document_id && d.fileHash === trial.sha256)}
              onClick={() => openSource(trial.input.document_id, row)}
              className="w-full text-left p-3 rounded-lg border border-slate-200 bg-white hover:border-rose-800 text-xs">
              <span className="flex gap-2 items-center text-rose-900 font-bold">#{i+1} / Page {row.page} {row.review && ' / Verify source'} <ArrowUpRight size={14}/></span>
              {row.phrase_found != null && <span className="block mt-1 font-semibold">{row.phrase_found ? 'Phrase found in passage' : 'Phrase missing'} / {row.page === trial.input.expected_page ? 'Expected page' : 'Other page'}</span>}
              <span className="block mt-2 whitespace-pre-wrap break-words">{row.snippet}</span>
            </button>)}
          </div>)}
        </div>
        <p className="text-xs text-slate-500">Retrieval only / {trial.config} / {trial.index_size} indexed chunks / {trial.rss_mb} MB process memory. Export includes the question, snippets, file digest and all trial timings.</p>
      </section>}
      <section className={card}>
        <h3 className="font-bold text-base text-slate-950">Independent acceptance <span className="ml-2 rounded-md bg-amber-100 px-2 py-1 text-xs text-amber-900">{report.overall_decision}</span></h3>
        <p>AC-1 needs representative source PDFs. AC-3 needs independent annotations, rare and critical cases, and two raters. AC-4 needs matched resource and quality measurements.</p>
        <p className="text-xs text-amber-900 bg-amber-50 p-3 rounded-lg break-words">{lock?.error || 'Manifest split verified.'} {report.missing_sources.length > 0 && 'Missing or placeholder PDFs: ' + report.missing_sources.join(', ')} The archived annotation replay cannot establish independent extraction accuracy.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs leading-5">
            <thead className="bg-slate-100"><tr>{['Measure','Portal target','Evidence still needed'].map(t => <th className="p-3" key={t}>{t}</th>)}</tr></thead>
            <tbody>{contract.map(([metric,target,need],i) => <tr key={metric} className="border-b border-slate-100">
              <th className="p-3"><span className="block font-mono text-rose-900">KPI-{i+1}</span>{metric}</th><td className="p-3">{target}</td><td className="p-3">{need}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className={card}>
        <h3 className="font-bold text-base text-slate-950">AC-2 / Failure detection and recovery</h3>
        {suite ? <><p>{suite.summary.passed_cases} of 5 controlled tests passed on {new Date(suite.created_at).toLocaleString()}. Expand a case to inspect its evidence.</p>
          {Object.values(suite.cases).map(c => <details key={c.case_id} className="border-t border-slate-200 pt-3">
            <summary className="cursor-pointer font-semibold">{c.case_id} / {c.name} / {c.status} / {c.recovery_time_ms} ms recovery</summary>
            <pre className="mt-3 p-3 bg-slate-50 whitespace-pre-wrap break-words text-xs">{JSON.stringify(c,null,2)}</pre>
          </details>)}</> : <p>No recovery report available.</p>}
      </section>
    </>}
  </main>;
}
