import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="page">
      <h1 className="page-title">No file here</h1>
      <p className="lead">This page does not exist. The gym may be listed under a different name.</p>
      <p className="actions">
        <Link className="button" href="/gyms">
          Search gyms
        </Link>
        <Link className="button button-quiet" href="/add">
          Add your gym
        </Link>
      </p>
    </main>
  );
}
