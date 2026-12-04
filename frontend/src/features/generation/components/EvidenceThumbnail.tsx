import React, { useEffect, useState } from 'react';
import { authFetch } from '../services/generationProjectService';

interface EvidenceThumbnailProps {
  projectId: string;
  evidenceId: string;
  filename: string;
  size?: number;
}

export const EvidenceThumbnail: React.FC<EvidenceThumbnailProps> = ({
  projectId,
  evidenceId,
  filename,
  size = 40
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const res = await authFetch(
          `/api/v1/generation/projects/${encodeURIComponent(projectId)}/evidence/${encodeURIComponent(evidenceId)}/content`
        );
        if (!res.ok) return;
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        // Ignore thumbnail fetch failure
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, evidenceId]);

  if (!src) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: 6,
          backgroundColor: '#E2E8F0',
          color: '#64748B',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 10,
          fontWeight: 700,
          flexShrink: 0
        }}
        title={filename}
      >
        IMG
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        title={`Preview ${filename}`}
        style={{
          padding: 0,
          border: '1px solid #CBD5E1',
          borderRadius: 6,
          overflow: 'hidden',
          width: size,
          height: size,
          backgroundColor: '#F8FAFC',
          cursor: 'pointer',
          flexShrink: 0
        }}
      >
        <img src={src} alt={filename} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      </button>

      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${filename}`}
          onClick={() => setExpanded(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 10,
              padding: 16,
              maxWidth: '90vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
              <strong style={{ fontSize: 13.5, color: '#0F172A' }}>{filename}</strong>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: 'pointer', fontSize: 12 }}
              >
                Close
              </button>
            </div>
            <img src={src} alt={filename} style={{ maxWidth: '84vw', maxHeight: '78vh', objectFit: 'contain', borderRadius: 6 }} />
          </div>
        </div>
      )}
    </>
  );
};

export default EvidenceThumbnail;
