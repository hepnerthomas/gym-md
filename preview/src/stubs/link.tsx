import type { AnchorHTMLAttributes, ReactNode } from 'react';

/** Maps the site's paths onto the plain #names a hosted preview page is allowed to use. */
export function toHash(href: string): string {
  const [path = '/', query = ''] = href.split('?');
  const gym = new URLSearchParams(query).get('gym');
  if (path === '/add') return gym ? `#update-${gym}` : '#add';
  if (path === '/gyms') return '#gyms';
  if (path.startsWith('/gyms/')) return `#gym-${path.slice('/gyms/'.length)}`;
  return '#home';
}

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string; children?: ReactNode; scroll?: boolean };

export default function Link({ href, scroll: _scroll, children, ...rest }: Props) {
  return (
    <a href={toHash(href)} {...rest}>
      {children}
    </a>
  );
}
