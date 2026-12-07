import React, { useState } from 'react';
import { useApp } from '../../app/providers';
import { ShieldCheck, Layers } from 'lucide-react';
import { UserManagementSection } from './UserManagementSection';

export const SettingsPage: React.FC = () => {
  const { currentUser } = useApp();
  const [density, setDensity] = useState<'compact' | 'comfortable'>('compact');

  return (
    <div style={{ padding: '24px', maxWidth: '1000px', margin: '0 auto' }}>
      <div style={{ marginBottom: '20px' }}>
        <h1 className="fiori-page-title">Workbench Settings & Platform Configuration</h1>
        <p className="fiori-page-subtitle">
          User profile preferences, display density, and environment configuration.
        </p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {/* User Identity Profile */}
        <div className="fiori-card">
          <div className="fiori-card-header">
            <div className="fiori-card-title">
              <ShieldCheck size={16} color="var(--fiori-teal)" /> User Profile & Role Simulation
            </div>
          </div>
          <div className="fiori-card-body" style={{ fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: '8px' }}>
              <span style={{ color: 'var(--fiori-text-secondary)', fontWeight: 500 }}>Active User:</span>
              <span><strong>{currentUser.name}</strong></span>

              <span style={{ color: 'var(--fiori-text-secondary)', fontWeight: 500 }}>Assigned Persona:</span>
              <span>{currentUser.role}</span>

              <span style={{ color: 'var(--fiori-text-secondary)', fontWeight: 500 }}>Enterprise Email:</span>
              <code>{currentUser.email}</code>

              <span style={{ color: 'var(--fiori-text-secondary)', fontWeight: 500 }}>Security Context:</span>
              <span>SAP BTP XSUAA Simulated Scope: <code>Fiorify_Lead_Consultant</code></span>
            </div>
          </div>
        </div>

        {/* Enterprise User Management (UI-003) */}
        <UserManagementSection currentUserRole={currentUser.role} />

        {/* Display Density */}
        <div className="fiori-card">
          <div className="fiori-card-header">
            <div className="fiori-card-title">
              <Layers size={16} color="var(--fiori-teal)" /> Display & Interface Density
            </div>
          </div>
          <div className="fiori-card-body" style={{ fontSize: '13px' }}>
            <div style={{ display: 'flex', gap: '20px', alignItems: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="density"
                  checked={density === 'compact'}
                  onChange={() => setDensity('compact')}
                />
                <span><strong>Compact Mode (Recommended):</strong> Optimized for high-density enterprise data tables.</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="density"
                  checked={density === 'comfortable'}
                  onChange={() => setDensity('comfortable')}
                />
                <span><strong>Comfortable Mode:</strong> Expanded table rows and input padding.</span>
              </label>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
