import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/local';
import { syncManager } from '../sync/manager';
import { Card, Empty } from '../components/ui';

export function SyncIssues() {
  const issues = useLiveQuery(() => db.outbox.where('status').anyOf('rejected', 'conflict').toArray(), [], []);
  const pending = useLiveQuery(() => db.outbox.where('status').equals('pending').toArray(), [], []);
  return (
    <>
      <Card title="Needs attention">
        {issues.length === 0 && <Empty>No rejected commands.</Empty>}
        <ul className="list">
          {issues.map((i) => (
            <li key={i.mutationId}>
              <div>
                <strong>
                  {i.entity}.{i.op}
                </strong>{' '}
                <span className="tag tag-danger">{i.status}</span>
                <p className="muted">{i.error}</p>
              </div>
              <div className="row">
                <button onClick={() => void syncManager.retry(i.mutationId)}>Retry</button>
                <button className="danger" onClick={() => void syncManager.discard(i.mutationId)}>
                  Discard
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card title={`Waiting to upload (${pending.length})`}>
        {pending.length === 0 && <Empty>Everything is uploaded.</Empty>}
        <ul className="list">
          {pending.map((p) => (
            <li key={p.mutationId}>
              {p.entity}.{p.op} <span className="muted">{new Date(p.createdAt).toLocaleString()}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
