import { LogOut } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { useLogo, useSettings } from '@/hooks/useSettings';
import saLogo from '@/assets/sa-logo.png';
import { APP_NAME } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { initialsOf, NAV_ITEMS } from './navigation';

/** The shop's SA logo. Its background is transparent, so place it on a dark surface. */
export function BrandMark({ className }: { className?: string }) {
  return <img src={saLogo} alt="" width={1028} height={322} className={cn('w-auto object-contain', className)} />;
}

/** Splits "Satyam Auto Store" into a white first word and a gold remainder, as in the wordmark. */
export function BrandName({ name, className }: { name: string; className?: string }) {
  const [first, ...rest] = name.trim().split(/\s+/);
  return (
    <span className={className}>
      <span className="text-white">{first}</span>
      {rest.length > 0 && <span className="text-brand-gold"> {rest.join(' ')}</span>}
    </span>
  );
}

export function Sidebar() {
  const { user, signOut } = useAuth();
  const { data: settings } = useSettings();
  const ownerName = settings?.authorized_signatory?.trim() || null;
  const { data: logo } = useLogo(settings?.logo_url);
  const companyName = settings?.company_name ?? APP_NAME;

  return (
    <aside className="hidden w-64 shrink-0 flex-col bg-sidebar text-white lg:flex">
      <div className="flex flex-col items-center px-5 pt-8 pb-7 text-center">
        {logo ? (
          <img src={logo} alt="" className="h-14 max-w-32 rounded-md bg-white object-contain p-1" />
        ) : (
          <BrandMark className="h-12" />
        )}
        <BrandName name={companyName} className="mt-3 block text-[22px] leading-tight font-semibold tracking-tight" />
      </div>

      <nav aria-label="Main" className="flex-1 space-y-1 px-3">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3.5 rounded-lg px-3.5 py-3 text-[15px] font-medium transition-colors',
                isActive ? 'bg-sidebar-raised text-white' : 'text-white/85 hover:bg-white/8 hover:text-white',
              )
            }
          >
            <item.icon className="size-6 shrink-0" strokeWidth={1.75} aria-hidden />
            {item.label}
          </NavLink>
        ))}
      </nav>

      <div className="mx-5 border-t border-white/15" />
      <div className="px-3 py-4">
        <div className="flex items-center gap-3 px-2.5 py-2">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white text-sm font-semibold text-accent">
            {initialsOf(ownerName ?? user?.email)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-medium text-white" title={user?.email ?? ''}>
              {user?.email ?? 'Owner'}
            </p>
            <p className="text-sm text-white/65">Owner</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-1 flex w-full items-center gap-3.5 rounded-lg px-3.5 py-3 text-[15px] font-medium text-white/85 transition-colors hover:bg-white/8 hover:text-white"
        >
          <LogOut className="size-6 shrink-0" strokeWidth={1.75} aria-hidden />
          Logout
        </button>
      </div>
    </aside>
  );
}
