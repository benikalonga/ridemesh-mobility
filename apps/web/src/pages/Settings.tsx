import { useState, type FormEvent } from 'react';
import { Card, Field } from '../components/ui';
import { deviceId, getSession, saveSession } from '../sync/session';

export function Settings() {
  const [s, setS] = useState(getSession);
  const [saved, setSaved] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    saveSession(s);
    setSaved(true);
  };
  return (
    <Card title="Device & operator">
      <form onSubmit={submit} className="form">
        <Field label="Device id">
          <input value={deviceId()} readOnly />
        </Field>
        <Field label="Operator code" hint="Opaque code issued by your identity provider, e.g. CREW_001">
          <input value={s.actorId} onChange={(e) => setS({ ...s, actorId: e.target.value.toUpperCase() })} required pattern="[A-Za-z0-9_-]{1,64}" />
        </Field>
        <Field label="Roles" hint="Comma separated. In production these come from verified IdP claims.">
          <input value={s.roles} onChange={(e) => setS({ ...s, roles: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Route code(s)" hint="Data partition(s) this device keeps offline">
          <input value={s.scope} onChange={(e) => setS({ ...s, scope: e.target.value.toUpperCase() })} />
        </Field>
        <button type="submit" className="primary">
          Save
        </button>
        {saved && <p className="muted">Saved. Local data will re-sync for the new scope.</p>}
      </form>
    </Card>
  );
}
