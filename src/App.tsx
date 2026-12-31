import { useEffect } from 'react';
import { SiteHeader } from './components/SiteHeader';
import { Brand } from './components/Brand';
import { HomePage } from './pages/HomePage';
import { ListPage } from './pages/ListPage';
import { Link, usePathname } from './router';

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <Brand />
        <p>Shared sign-up lists that keep their place.</p>
        <div className="footer-links">
          <Link to="/">Home</Link>
          <Link to="/#create">Create a list</Link>
          <span>Built for group chats everywhere.</span>
        </div>
      </div>
    </footer>
  );
}

export default function App() {
  const pathname = usePathname();
  const listMatch = pathname.match(/^\/list\/([^/]+)\/?$/);
  const listId = listMatch ? decodeURIComponent(listMatch[1]) : null;
  const knownRoute = pathname === '/' || listId !== null;

  useEffect(() => {
    if (listId) document.title = 'Shared list — Rollcall';
    else if (pathname === '/') document.title = 'Rollcall — sign-up lists that keep their place';
    else document.title = 'Page not found — Rollcall';
  }, [listId, pathname]);

  return (
    <div className="app-shell">
      <SiteHeader />
      {listId ? (
        <ListPage id={listId} />
      ) : knownRoute ? (
        <HomePage />
      ) : (
        <main className="container list-container">
          <div className="state-card">
            <p className="eyebrow">404</p>
            <h1>This page took a wrong turn.</h1>
            <p>The page you asked for is not here. Head home to create a list or open one you saved.</p>
            <div className="state-actions">
              <Link to="/" className="button button-primary">
                Go home
              </Link>
            </div>
          </div>
        </main>
      )}
      <Footer />
    </div>
  );
}
