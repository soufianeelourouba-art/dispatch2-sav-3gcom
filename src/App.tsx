import React, { useState, useEffect } from 'react';
import { User, Ticket } from './types';
import { store, AuthStatus } from './services/storage';
import { canSee } from './types';
import { AppShell } from './components/layout/AppShell';
import { DispatchView } from './components/orienteur/DispatchView';
import { LiveMonitoringView } from './components/orienteur/LiveMonitoringView';
import { ImportExcelView } from './components/orienteur/ImportExcelView';
import { SpecialQueuesView } from './components/orienteur/SpecialQueuesView';
import { ManagerDashboardView } from './components/manager/ManagerDashboardView';
import { ReferentielView } from './components/manager/ReferentielView';
import { TechniciensView } from './components/manager/TechniciensView';
import { TelegramSimulatorDrawer } from './components/telegram/TelegramSimulatorDrawer';
import { TicketHistoryModal } from './components/TicketHistoryModal';
import { LoginView } from './components/auth/LoginView';
import { TechnicianMobilePortal } from './components/technician/TechnicianMobilePortal';
import { PrestationsView } from './components/prestations/PrestationsView';
import { ConnectView } from './components/connect/ConnectView';
import { NaView } from './components/na/NaView';
import { ChangePasswordView } from './components/auth/ChangePasswordView';

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(store.getCurrentUser());
  const [authStatus, setAuthStatus] = useState<AuthStatus>(store.getAuthStatus());
  const [activeTab, setActiveTab] = useState<string>('dispatch');
  const [isSimulatorOpen, setIsSimulatorOpen] = useState<boolean>(false);
  const [inspectedTicket, setInspectedTicket] = useState<Ticket | null>(null);
  const [, setVersion] = useState<number>(0);

  // Subscribe to storage changes for pure reactivity
  useEffect(() => {
    const handleStoreChange = () => {
      const next = store.getCurrentUser();
      setCurrentUser(prev => {
        // Land on the role's home tab right after signing in
        if (next && (!prev || prev.role !== next.role)) {
          setActiveTab(!canSee(next, 'SAV') ? 'na' : next.role === 'DISPATCHER' ? 'dispatch' : 'connect');
        }
        return next;
      });
      setAuthStatus(store.getAuthStatus());
      setVersion(v => v + 1);
    };

    const unsubscribe = store.subscribe(handleStoreChange);
    return () => unsubscribe();
  }, []);

  const [passwordOpen, setPasswordOpen] = useState(false);

  const handleLogout = () => {
    store.logout();
  };

  // Mobile technician portal, opened with the technician's secret link (?act=...)
  const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const actParam = urlParams?.get('act') || urlParams?.get('start');

  if (actParam) {
    return (
      <TechnicianMobilePortal
        activationToken={actParam}
        onExitPortal={() => {
          window.history.replaceState({}, document.title, window.location.pathname);
          setVersion(v => v + 1);
        }}
      />
    );
  }

  if (authStatus === 'LOADING') {
    return (
      <div className="min-h-screen bg-brand-navy-900 flex items-center justify-center text-white/60 text-sm">
        Chargement de votre espace…
      </div>
    );
  }

  // If user is not logged in, display the secure LoginView
  if (!currentUser) {
    return <LoginView noProfile={authStatus === 'NO_PROFILE'} noConnection={authStatus === 'NO_CONNECTION'} connectionError={store.getConnectionError()} />;
  }

  // An orienteur only reaches the screens of his activities (SAV, NA or both)
  // "Prestations" is for the manager only
  const tabAllowed = (t: string) => currentUser.role === 'MANAGER'
    ? canSee(currentUser, 'SAV') || t === 'na' // "manager NA": the NA dashboard only
    : t === 'prestations' ? false : t === 'na' ? canSee(currentUser, 'NA') : t === 'techniciens' ? true : canSee(currentUser, 'SAV');
  const tab = tabAllowed(activeTab) ? activeTab : !canSee(currentUser, 'SAV') ? 'na' : currentUser.role === 'MANAGER' ? 'connect' : 'dispatch';

  // Default password given by the manager: choose one's own before anything else
  if (currentUser.mustChangePassword) {
    return <ChangePasswordView forced name={currentUser.name} onLogout={handleLogout} />;
  }

  // Calculate sum check for the active scope
  // Orienteurs work on the day's set; the manager keeps the overall figures
  const sumCheck = store.computeSumCheck(currentUser, currentUser.role === 'DISPATCHER');

  return (
    <AppShell
      currentUser={currentUser}
      sumCheck={sumCheck}
      activeTab={tab}
      onTabChange={t => setActiveTab(t)}
      onLogout={handleLogout}
      onChangePassword={() => setPasswordOpen(true)}
    >
      {passwordOpen && <ChangePasswordView forced={false} name={currentUser.name} onClose={() => setPasswordOpen(false)} onLogout={handleLogout} />}

        
        {/* Orienteur Scoped Views */}
        {currentUser.role === 'DISPATCHER' && (
          <>
            {tab === 'dispatch' && (
              <DispatchView
                currentUser={currentUser}
                onOpenTicketHistory={t => setInspectedTicket(t)}
                onNavigateToImport={() => setActiveTab('import')}
                onNavigateToSuivi={() => setActiveTab('suivi')}
              />
            )}

            {tab === 'suivi' && (
              <LiveMonitoringView
                currentUser={currentUser}
                onOpenTicketHistory={t => setInspectedTicket(t)}
                onOpenSimulator={() => setIsSimulatorOpen(true)}
              />
            )}

            {tab === 'import' && (
              <ImportExcelView
                currentUser={currentUser}
                onImportCompleted={() => setActiveTab('dispatch')}
              />
            )}

            {tab === 'techniciens' && (
              <TechniciensView currentUser={currentUser} />
            )}

            {tab === 'connect' && (
              <ConnectView currentUser={currentUser} onOpenTicketHistory={t => setInspectedTicket(t)} />
            )}

            {tab === 'na' && <NaView currentUser={currentUser} />}

            {tab === 'files' && (
              <SpecialQueuesView
                currentUser={currentUser}
                onOpenTicketHistory={t => setInspectedTicket(t)}
              />
            )}
          </>
        )}

        {/* Manager Consolidated Views */}
        {currentUser.role === 'MANAGER' && (
          <>
            {tab === 'manager-dashboard' && (
              <ManagerDashboardView onOpenTicketHistory={t => setInspectedTicket(t)} />
            )}

            {tab === 'connect' && (
              <ConnectView currentUser={currentUser} onOpenTicketHistory={t => setInspectedTicket(t)} />
            )}

            {tab === 'na' && <NaView currentUser={currentUser} />}

            {tab === 'prestations' && (
              <PrestationsView currentUser={currentUser} onOpenTicketHistory={t => setInspectedTicket(t)} />
            )}

            {tab === 'referentiel' && (
              <ReferentielView />
            )}

            {tab === 'techniciens' && (
              <TechniciensView currentUser={currentUser} />
            )}

            {tab === 'import' && (
              <ImportExcelView
                currentUser={currentUser}
                onImportCompleted={() => setActiveTab('manager-dashboard')}
              />
            )}
          </>
        )}

      {/* Telegram Smartphone Interactive Simulator Drawer (§6 & §10) */}
      <TelegramSimulatorDrawer
        isOpen={isSimulatorOpen}
        onClose={() => setIsSimulatorOpen(false)}
      />

      {/* Append-Only Event Replay Modal (§8.1 & §8.5) */}
      <TicketHistoryModal
        ticket={inspectedTicket}
        onClose={() => setInspectedTicket(null)}
      />

    </AppShell>
  );
}
