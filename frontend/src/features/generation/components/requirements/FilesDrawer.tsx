import React, { useEffect } from 'react';
import { X, FileText, Image as ImageIcon } from 'lucide-react';

export interface DrawerFileItem {
  evidenceId: string;
  originalFilename: string;
  sizeBytes: number;
  detectedType?: string;
  reviewStatus?: string;
  findingCount: number;
  acceptedCount: number;
}

interface FilesDrawerProps {
  open: boolean;
  files: DrawerFileItem[];
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FilesDrawer: React.FC<FilesDrawerProps> = ({ open, files, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="req-v2-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Uploaded files"
      data-testid="req-v2-files-drawer"
      onClick={onClose}
    >
      <div className="req-v2-drawer" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
            Files ({files.length})
          </h2>
          <button
            type="button"
            className="req-v2-btn-secondary"
            onClick={onClose}
            aria-label="Close files drawer"
            data-testid="req-v2-files-drawer-close"
          >
            <X size={16} />
          </button>
        </div>

        {files.length === 0 ? (
          <div style={{ padding: 'var(--req-space-6) 0', color: 'var(--req-text-secondary)', fontSize: 'var(--req-fs-body)' }}>
            No files uploaded yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-3)' }}>
            {files.map((f) => {
              const isImg = ['PNG', 'JPEG', 'WEBP'].includes(String(f.detectedType || '').toUpperCase());
              return (
                <div
                  key={f.evidenceId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--req-space-3)',
                    padding: 'var(--req-space-3)',
                    borderRadius: 'var(--req-radius-card)',
                    border: '1px solid var(--req-border)',
                    backgroundColor: 'var(--req-bg-card)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)', minWidth: 0 }}>
                    {isImg ? <ImageIcon size={16} color="#6B7280" /> : <FileText size={16} color="#6B7280" />}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--req-fs-body)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f.originalFilename}
                      </div>
                      <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
                        {formatSize(f.sizeBytes)} · {f.findingCount} found · {f.acceptedCount} accepted
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
