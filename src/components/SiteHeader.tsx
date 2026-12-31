import { Brand } from './Brand';
import { ArrowUpRight } from './Icons';
import { navigate, usePathname } from '../router';

export function goToCreate(): void {
  const scroll = () => document.getElementById('create')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (window.location.pathname === '/') {
    scroll();
  } else {
    navigate('/');
    window.setTimeout(scroll, 80);
  }
}

export function SiteHeader() {
  const pathname = usePathname();
  const isHome = pathname === '/';

  return (
    <header className="site-header">
      <div className="container nav-inner">
        <Brand />
        <nav className="nav-links" aria-label="Primary">
          {isHome ? (
            <a href="#how" className="nav-text-link">
              How it works
            </a>
          ) : (
            <button type="button" className="nav-text-link" onClick={goToCreate}>
              How it works
            </button>
          )}
          <button type="button" className="button button-small button-ink" onClick={goToCreate}>
            {isHome ? 'Create a list' : 'Make your own list'}
            <ArrowUpRight size={16} />
          </button>
        </nav>
      </div>
    </header>
  );
}
