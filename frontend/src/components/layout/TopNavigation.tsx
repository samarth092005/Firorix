import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Menu,
  ChevronDown,
  Server,
  Sparkles,
  LogOut,
  User,
  ShieldCheck,
  RotateCcw
} from 'lucide-react';
import { useApp } from '../../app/providers';
import { ConfirmDialog } from '../dialogs/ConfirmDialog';
import { authService } from '../../services/authService';
import { uiConfig } from '../../config/uiConfig';
import { FiorifyLogo } from '../common/FiorifyLogo';
import { SystemConnectionState } from '../../services/contracts/types';

export interface TopNavigationProps {
  onToggleSidebar: () => void;
  isSidebarCollapsed: boolean;
  systemConnectionState?: SystemConnectionState;
}

export const TopNavigation: React.FC<TopNavigationProps> = ({
  onToggleSidebar,
  systemConnectionState = 'DEMO_MODE'
}) => {
  const navigate = useNavigate();
  const [showUserMenu, setShowUserMenu] = useState(false);

  const userMenuRef = useRef<HTMLDivElement>(null);

  // Close menus when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <header
      style={{
        height: '48px',
        backgroundColor: '#FFFFFF',
        color: 'var(--fiori-text-primary, #0F172A)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 20px',
        borderBottom: '1px solid var(--fiori-border, #E2E8F0)',
        position: 'sticky',
        top: 0,
        zIndex: 100,
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)'
      }}
    >
      {/* Left: Sidebar Toggle & Modern Brand Logo */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <button
          type="button"
          onClick={onToggleSidebar}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--fiori-text-secondary, #475569)',
            cursor: 'pointer',
            padding: '6px',
            borderRadius: 'var(--radius-sm, 6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'all 0.15s ease'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = '#F1F5F9';
            e.currentTarget.style.color = '#0F172A';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.color = '#475569';
          }}
          aria-label="Toggle navigation sidebar"
          title="Toggle Navigation Sidebar"
        >
          <Menu size={18} />
        </button>

        <FiorifyLogo
          variant="compact"
          size="sm"
          onClick={() => navigate('/overview')}
        />
      </div>

      {/* Center: Clean & Uncluttered Workspace Context */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          fontSize: '13px',
          color: 'var(--fiori-text-secondary, #64748B)',
          fontWeight: 500
        }}
        className="fiori-topbar-context"
      >
        <span>{uiConfig.brand.workspaceName}</span>
      </div>

      {/* Right: User Persona */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* User Profile Menu */}
        <div ref={userMenuRef} style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={() => {
              setShowUserMenu(!showUserMenu);
            }}
            style={{
              background: showUserMenu ? '#F1F5F9' : 'transparent',
              border: 'none',
              borderRadius: 'var(--radius-sm, 6px)',
              padding: '4px 8px',
              color: 'var(--fiori-text-primary, #0F172A)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              transition: 'all 0.15s ease'
            }}
            onMouseEnter={(e) => {
              if (!showUserMenu) e.currentTarget.style.backgroundColor = '#F1F5F9';
            }}
            onMouseLeave={(e) => {
              if (!showUserMenu) e.currentTarget.style.backgroundColor = 'transparent';
            }}
            aria-label="User profile and settings"
          >
            {(() => {
              const u = authService.getUser();
              const initial = u?.name ? u.name.charAt(0).toUpperCase() : (u?.email ? u.email.charAt(0).toUpperCase() : 'U');
              const displayName = u?.name || (u?.email ? u.email.split('@')[0] : 'User');
              return (
                <>
                  <div
                    style={{
                      width: '26px',
                      height: '26px',
                      borderRadius: '50%',
                      backgroundColor: u?.isDemo ? '#FEF3C7' : 'var(--fiori-primary-light, #EFF6FF)',
                      color: u?.isDemo ? '#D97706' : 'var(--fiori-primary, #0066FF)',
                      border: u?.isDemo ? '1px solid #FCD34D' : '1px solid #BFDBFE',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '11px',
                      fontWeight: 700
                    }}
                  >
                    {initial}
                  </div>
                  <span style={{ fontSize: '13px', fontWeight: 500, color: '#0F172A' }}>
                    {displayName}
                  </span>
                  {u?.isDemo && (
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        backgroundColor: '#FEF3C7',
                        color: '#92400E',
                        fontWeight: 700,
                        border: '1px solid #FDE68A'
                      }}
                    >
                      DEMO
                    </span>
                  )}
                </>
              );
            })()}
            <ChevronDown size={13} color="#64748B" />
          </button>

          {showUserMenu && (
            <div
              style={{
                position: 'absolute',
                right: 0,
                top: '40px',
                width: '220px',
                backgroundColor: '#FFFFFF',
                borderRadius: 'var(--radius-md, 10px)',
                boxShadow: 'var(--fiori-shadow-lg)',
                border: '1px solid var(--fiori-border, #E2E8F0)',
                color: 'var(--fiori-text-primary, #0F172A)',
                zIndex: 200,
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  padding: '12px 14px',
                  borderBottom: '1px solid var(--fiori-border, #E2E8F0)',
                  backgroundColor: '#F8FAFC'
                }}
              >
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0F172A' }}>
                  {authService.getUser()?.name || 'SAP Lead Consultant'}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--fiori-text-secondary, #475569)', marginTop: '2px' }}>
                  {authService.getUser()?.email || 'consultant@fiorify.corp'}
                </div>
              </div>

              <div style={{ padding: '4px 0' }}>
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    navigate('/settings');
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 14px',
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    fontSize: '12px',
                    color: 'var(--fiori-text-primary, #0F172A)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <User size={14} color="#64748B" />
                  My Profile
                </button>


                <div style={{ height: '1px', backgroundColor: 'var(--fiori-border, #E2E8F0)', margin: '4px 0' }} />

                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    navigate('/system-configuration');
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 14px',
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    fontSize: '12px',
                    color: 'var(--fiori-text-primary, #0F172A)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <ShieldCheck size={14} color="var(--fiori-primary, #0066FF)" />
                  Authorized System Configuration
                </button>

                



                <div style={{ height: '1px', backgroundColor: 'var(--fiori-border, #E2E8F0)', margin: '4px 0' }} />

                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    authService.logout();
                    navigate('/login');
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 14px',
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    fontSize: '12px',
                    color: '#B91C1C',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FEE2E2')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <LogOut size={14} color="#B91C1C" />
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
