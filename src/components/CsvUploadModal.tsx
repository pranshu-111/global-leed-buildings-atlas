import React, { useRef, useState } from 'react';
import { Download, RotateCcw, Upload, X } from 'lucide-react';
import { buildSampleCsv, parseLeedCsv } from '../utils/csvParser';
import type { CountryLeedRecord } from '../types/leed';

interface CsvUploadModalProps {
  open: boolean;
  onClose: () => void;
  onDataLoaded: (records: CountryLeedRecord[], summary: string) => void;
  onResetDefault: () => void;
  isCustomData: boolean;
}

export const CsvUploadModal: React.FC<CsvUploadModalProps> = ({
  open,
  onClose,
  onDataLoaded,
  onResetDefault,
  isCustomData,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  if (!open) return null;

  const handleFile = async (file: File) => {
    setError(null);
    try {
      const text = await file.text();
      const result = parseLeedCsv(text);
      onDataLoaded(result.records, result.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse CSV file.');
    }
  };

  const handleDownloadSample = () => {
    const csv = buildSampleCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'usgbc-leed-2025-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="glass-dock w-full max-w-md rounded-2xl border border-white/[0.12] p-5 text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-white">
              Upload USGBC CSV
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Replace anchor data with official USGBC / GBCI project exports. Official tiers only:
              Platinum, Gold, Silver, Certified.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleFile(file);
          }}
          onClick={() => inputRef.current?.click()}
          className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-5 py-8 cursor-pointer transition-all ${
            dragging
              ? 'border-[#7CE8FF] bg-[#7CE8FF]/10'
              : 'border-white/20 bg-white/[0.02] hover:border-sky-300/50 hover:bg-white/[0.04]'
          }`}
        >
          <Upload className="h-6 w-6 text-[#7CE8FF] mb-2.5" />
          <p className="text-sm font-medium text-slate-100">Drop CSV file here or click to browse</p>
          <p className="font-mono text-[10px] text-slate-400 mt-1.5 text-center">
            country, iso_code, gsm_million, projects, platinum_gsm_m, gold_gsm_m, silver_gsm_m, certified_gsm_m
          </p>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
            }}
          />
        </div>

        {error && (
          <p className="mt-3 rounded-lg bg-rose-500/15 border border-rose-400/30 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleDownloadSample}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.09] transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#7CE8FF]" />
            Download Template CSV
          </button>

          {isCustomData && (
            <button
              type="button"
              onClick={() => {
                onResetDefault();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-400/10 transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset 2025 Anchor
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
