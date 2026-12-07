import React from 'react';
import { useNavigate } from 'react-router-dom';
import { AssessmentRecord } from '../../../services/contracts/types';
import { StatusBadge } from '../../../components/status/StatusBadge';
import {
  Compass,
  ArrowLeft,
  History,
  Download,
  Server,
  FileCode,
  ShieldCheck,
  Calendar,
  Layers
} from 'lucide-react';

export interface AssessmentHeaderProps {
  assessment: AssessmentRecord;
  onOpenDiscoveryDetails?: () => void;
  onOpenExportModal: () => void;
}

export const AssessmentHeader: React.FC<AssessmentHeaderProps> = ({
  assessment,
  onOpenExportModal
}) => {
  const navigate = useNavigate();

  const formatAssessedDate = (dateStr?: string) => {
    if (!dateStr) return 'Today';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return 'Today';
    }
  };

  const displayRelease = assessment.targetRelease || (assessment as any).release || (assessment as any).targetSystem?.release || 'SAP S/4HANA 2023 FPS01';
  const displayAssessedDate = formatAssessedDate(assessment.createdAt || assessment.updatedAt || (assessment as any).lastAssessed);

  return (
    <div
      style={{
        backgroundColor: 'var(--fiori-surface, #FFFFFF)',
        border: '1px solid var(--fiori-border, #DDE2E5)',
        borderRadius: 'var(--radius-md, 8px)',
        padding: '18px 22px',
        boxShadow: 'var(--fiori-shadow-xs, 0 1px 2px rgba(29, 45, 62, 0.04))',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}
    >
      {/* Top Row: Title, TCode, Badges & Action Buttons */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '14px'
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span
              style={{
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: '18px',
                fontWeight: 700,
                color: 'var(--fiori-primary, #0070F2)',
                backgroundColor: 'var(--fiori-primary-light, #E8F1FC)',
                padding: '3px 10px',
                borderRadius: 'var(--radius-sm, 6px)',
                border: '1px solid var(--fiori-info-border, #B4D5FE)'
              }}
            >
              {assessment.tcode}
            </span>
            <h1
              style={{
                margin: 0,
                fontSize: '18px',
                fontWeight: 600,
                color: 'var(--fiori-text-primary, #1D2D3E)'
              }}
            >
              {assessment.description}
            </h1>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
              fontSize: '12px',
              color: 'var(--fiori-text-secondary, #556B82)',
              marginTop: '6px',
              flexWrap: 'wrap'
            }}
          >
            <span>
              Business Area: <strong style={{ color: 'var(--fiori-text-primary, #1D2D3E)' }}>{assessment.businessArea}</strong>
              {assessment.subArea && ` / ${assessment.subArea}`}
            </span>
            <span>•</span>
            <span>
              Release: <strong style={{ color: 'var(--fiori-text-primary, #1B2838)' }}>{displayRelease}</strong>
            </span>
            <span>•</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Calendar size={13} /> Assessed: <strong>{displayAssessedDate}</strong>
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="fiori-btn fiori-btn-primary"
            onClick={onOpenExportModal}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', height: '32px' }}
          >
            <Download size={14} /> Export Assessment
          </button>
        </div>
      </div>
    </div>
  );
};
