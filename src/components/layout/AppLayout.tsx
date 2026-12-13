import { CalendarDays, ChevronDown, FileDown, LogOut, Menu, Settings, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { useSettings } from '@/hooks/useSettings';
import { APP_NAME } from '@/lib/constants';
import { formatDateLong, todayISO } from '@/lib/date';
import { cn } from '@/lib/utils';
import { cleanUpSharedPdfs } from '@/services/settingsService';
import { GlobalSearch } from './GlobalSearch';
import { initialsOf, NAV_ITEMS } from './navigation';
import { OverlayProvider } from './Overlays';
import { BrandMark, Sidebar } from './Sidebar';

function ProfileMenu() {
  const { user, signOut } = useAuth();
  const { data: settings } = useSettings();
  const ownerName = settings?.authorized_signatory?.trim() || null;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        className="flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 hover:bg-accent-soft"
      >
        <span className="flex size-10 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white">{initialsOf(ownerName ?? user?.email)}</span>
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-pop">
          <p className="truncate px-3 py-2 text-sm text-muted">{user?.email}</p>
          <Link role="menuitem" to="/settings" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] text-ink hover:bg-accent-soft">
            <Settings className="size-5 text-muted" aria-hidden /> Settings
          </Link>
          <button role="menuitem" type="button" onClick={() => void signOut()} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] text-ink hover:bg-accent-soft">
            <LogOut className="size-5 text-muted" aria-hidden /> Logout
          </button>
        </div>
      )}
    </div>
  );
}

/** Phone navigation: four primary destinations plus a "More" sheet. */
function MobileTabBar() {
  const { signOut } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const location = useLocation();
  const primary = NAV_ITEMS.slice(0, 4);
  const moreActive = ['/reports', '/settings'].some((p) => location.pathname.startsWith(p));

  useEffect(() => setMoreOpen(false), [location.pathname]);

  const tab = 'flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium';

  return (
    <>
      {moreOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setMoreOpen(false)} aria-hidden />
          <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-surface p-3 pb-24 shadow-pop">
            <Link to="/reports" className="flex items-center gap-3.5 rounded-lg px-4 py-3.5 text-base text-ink hover:bg-accent-soft">
              <FileDown className="size-6 text-accent" aria-hidden /> Reports & Exports
            </Link>
            <Link to="/settings" className="flex items-center gap-3.5 rounded-lg px-4 py-3.5 text-base text-ink hover:bg-accent-soft">
              <Settings className="size-6 text-accent" aria-hidden /> Settings
            </Link>
            <button type="button" onClick={() => void signOut()} className="flex w-full items-center gap-3.5 rounded-lg px-4 py-3.5 text-base text-ink hover:bg-accent-soft">
              <LogOut className="size-6 text-accent" aria-hidden /> Logout
            </button>
          </div>
        </div>
      )}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        {primary.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => cn(tab, isActive && !moreOpen ? 'text-accent' : 'text-muted')}>
            <item.icon className="size-6" strokeWidth={1.75} aria-hidden />
            {item.shortLabel}
          </NavLink>
        ))}
        <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} className={cn(tab, moreOpen || moreActive ? 'text-accent' : 'text-muted')}>
          {moreOpen ? <X className="size-6" strokeWidth={1.75} aria-hidden /> : <Menu className="size-6" strokeWidth={1.75} aria-hidden />}
          More
        </button>
      </nav>
    </>
  );
}

export function AppLayout() {
  const { data: settings } = useSettings();
  const companyName = settings?.company_name ?? APP_NAME;

  useEffect(() => {
    document.title = companyName;
  }, [companyName]);

  // Once a day, quietly delete shared statement PDFs whose 7-day link has expired, to save storage.
  const businessId = settings?.business_id;
  useEffect(() => {
    if (!businessId) return;
    const key = 'shared-pdf-cleanup';
    const today = todayISO();
    try {
      if (localStorage.getItem(key) === today) return;
      localStorage.setItem(key, today);
    } catch {
      // Private browsing: just run it this session.
    }
    void cleanUpSharedPdfs(businessId).catch(() => undefined);
  }, [businessId]);

  return (
    <OverlayProvider>
      <div className="flex min-h-dvh bg-canvas">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b border-line bg-canvas/95 backdrop-blur">
            <div className="flex items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
              <Link to="/" className="flex h-10 shrink-0 items-center rounded-lg bg-sidebar px-2 lg:hidden" aria-label={companyName}>
                <BrandMark className="h-5" />
              </Link>
              <GlobalSearch className="min-w-0 flex-1 lg:max-w-xl" />
              <div className="ml-auto flex items-center gap-4">
                <p className="hidden items-center gap-2 text-[15px] font-medium text-ink md:flex">
                  <CalendarDays className="size-5 text-muted" aria-hidden />
                  {formatDateLong(todayISO())}
                </p>
                <ProfileMenu />
              </div>
            </div>
          </header>
          <main className="flex-1 px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pb-10">
            <Outlet />
          </main>
        </div>
        <MobileTabBar />
      </div>
    </OverlayProvider>
  );
}
