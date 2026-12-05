import { useCallback, useEffect, useState } from 'react';
import { BloatDashboard } from './components/BloatDashboard.js';
import { Header, type MainTab } from './components/Header.js';
import { InspectorDrawer, type InspectorSubTab } from './components/InspectorDrawer.js';
import { KpiStrip } from './components/KpiStrip.js';
import { LogsPanel } from './components/LogsPanel.js';
import { TimelineTable } from './components/TimelineTable.js';
import { useLiveStream } from './hooks/useLiveStream.js';
import { useTheme } from './hooks/useTheme.js';

export function App() {
  const {
    snapshot,
    wsStatus,
    paused,
    togglePause,
    clearSession,
    replayRequest,
    importTraceFile,
    updateThresholds,
  } = useLiveStream();
  const { resolved: theme, toggle: toggleTheme } = useTheme();

  const [activeTab, setActiveTab] = useState<MainTab>('timeline');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorSubTab>('payload');
  const [compareBaselineId, setCompareBaselineId] = useState<string | undefined>(undefined);
  const [importError, setImportError] = useState<string | null>(null);

  const selectedExchange =
    snapshot?.exchanges.find((e) => e.id === selectedId) ?? null;

  // Esc closes inspector drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedId) {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId]);

  const handleInspectFromAnywhere = useCallback((id: string, diffBaselineId?: string) => {
    setSelectedId(id);
    setActiveTab('timeline');
    if (diffBaselineId) {
      setCompareBaselineId(diffBaselineId);
      setInspectorTab('diff');
    } else {
      setCompareBaselineId(undefined);
      setInspectorTab('payload');
    }
  }, []);

  const handleImport = useCallback(
    async (file: File) => {
      setImportError(null);
      const res = await importTraceFile(file);
      if (!res.ok) {
        setImportError(res.error ?? 'Failed to import trace file.');
      } else {
        setSelectedId(null);
      }
    },
    [importTraceFile],
  );

  if (!snapshot) {
    return (
      <div className="h-full flex items-center justify-center text-sm font-mono-code" style={{ color: 'var(--text-secondary)' }}>
        Connecting to mcp-lens server…
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <Header
        meta={snapshot.meta}
        wsStatus={wsStatus}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        alertCount={snapshot.metrics.alertCount}
        criticalAlertCount={snapshot.metrics.criticalAlertCount}
        logCount={snapshot.logs.length}
        paused={paused}
        onTogglePause={togglePause}
        onClear={() => {
          setSelectedId(null);
          void clearSession();
        }}
        onImport={(file) => void handleImport(file)}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {importError ? (
        <div
          className="px-4 py-2 text-xs flex items-center justify-between border-b"
          style={{
            backgroundColor: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <span>Import failed: {importError}</span>
          <button type="button" onClick={() => setImportError(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      ) : null}

      <KpiStrip
        metrics={snapshot.metrics}
        thresholds={snapshot.thresholds}
        onJumpToBloat={() => setActiveTab('bloat')}
      />

      <main className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'timeline' ? (
          <div className="h-full flex min-h-0">
            <div className={selectedExchange ? 'w-full lg:w-[52%] min-w-0 h-full' : 'w-full h-full'}>
              <TimelineTable
                exchanges={snapshot.exchanges}
                thresholds={snapshot.thresholds}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setCompareBaselineId(undefined);
                }}
              />
            </div>

            {selectedExchange ? (
              <div className="fixed inset-0 z-30 lg:static lg:z-auto lg:w-[48%] h-full">
                <InspectorDrawer
                  exchange={selectedExchange}
                  allExchanges={snapshot.exchanges}
                  alerts={snapshot.alerts}
                  canReplay={snapshot.meta.canReplay}
                  activeSubTab={inspectorTab}
                  onSubTabChange={setInspectorTab}
                  compareBaselineId={compareBaselineId}
                  onClose={() => setSelectedId(null)}
                  onReplay={replayRequest}
                  onSelectExchange={handleInspectFromAnywhere}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {activeTab === 'bloat' ? (
          <BloatDashboard
            metrics={snapshot.metrics}
            thresholds={snapshot.thresholds}
            toolSchemas={snapshot.toolSchemas}
            alerts={snapshot.alerts}
            exchanges={snapshot.exchanges}
            onInspectExchange={(id) => handleInspectFromAnywhere(id)}
            onUpdateThresholds={(patch) => void updateThresholds(patch)}
          />
        ) : null}

        {activeTab === 'logs' ? <LogsPanel logs={snapshot.logs} /> : null}
      </main>
    </div>
  );
}
