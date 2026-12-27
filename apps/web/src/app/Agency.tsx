import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Role } from '@negsift/api';
import { api } from '../lib/api.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Dialog, Loaded, messageOf, Note, useToast } from '../ui/ui.tsx';
import { ROLE_LIST, roleName } from './Shell.tsx';

interface Team {
  readonly people: readonly {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly role: Role;
    readonly clientIds: readonly string[];
  }[];
  readonly invites: readonly { readonly email: string; readonly role: Role }[];
}

export default function Agency({ me, clients }: { me: Me; clients: readonly Client[] }): ReactNode {
  const queries = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(me.person?.agency ?? '');
  const [inviting, setInviting] = useState(false);
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => api.get<Team>('/team'),
    enabled: me.person?.role === 'owner',
  });
  if (me.person?.role !== 'owner') {
    return (
      <div className="page narrow">
        <h1>Only the owner can open this</h1>
      </div>
    );
  }
  const change = async (body: unknown, text: string): Promise<void> => {
    try {
      await api.patch('/agency', body);
      await queries.invalidateQueries({ queryKey: ['me'] });
      toast(text);
    } catch (e) {
      toast(messageOf(e));
    }
  };
  const readLogo = (file: File | undefined): void => {
    if (!file) return;
    if (!/^image\/(?:png|jpeg|webp)$/.test(file.type) || file.size > 280_000)
      return toast('Use a PNG, JPG or WebP picture under 280 KB');
    const reader = new FileReader();
    reader.onload = () => void change({ logo: reader.result }, 'Logo saved. New reports carry it');
    reader.readAsDataURL(file);
  };
  const remove = async (id: string): Promise<void> => {
    try {
      await api.delete(`/team/${id}`);
      await team.refetch();
      toast('Removed. They are signed out everywhere');
    } catch (e) {
      toast(messageOf(e));
    }
  };
  return (
    <div className="page narrow">
      <h1>Agency and team</h1>
      <form
        className="sheet form"
        onSubmit={(e) => (e.preventDefault(), void change({ name }, 'Name saved'))}
      >
        <h2>On client reports</h2>
        <div className="form-grid">
          <label className="field">
            <span>Agency name</span>
            <input
              className="input"
              value={name}
              required
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="field">
            <span>Logo</span>
            {me.person.logo && (
              <img src={me.person.logo} alt="Your logo" style={{ maxHeight: 48, maxWidth: 200 }} />
            )}
            <div className="row">
              <Button small onClick={() => input.current?.click()}>
                {me.person.logo ? 'Change' : 'Add a logo'}
              </Button>
              {me.person.logo && (
                <Button
                  small
                  kind="plain"
                  onClick={() => void change({ logo: null }, 'Logo removed')}
                >
                  Remove
                </Button>
              )}
            </div>
            <input
              ref={input}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => readLogo(e.target.files?.[0])}
            />
          </div>
        </div>
        <div>
          <Button type="submit">Save name</Button>
        </div>
      </form>
      <section className="sheet form">
        <div className="row">
          <h2>Team</h2>
          <span className="push" />
          {me.accounts && (
            <Button small onClick={() => setInviting(true)}>
              Invite someone
            </Button>
          )}
        </div>
        <Loaded query={team} lines={3}>
          {(data) => (
            <table className="small-table">
              <tbody>
                {data.people.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <b>{p.name}</b>
                      {!me.person?.sample && <div className="soft">{p.email}</div>}
                    </td>
                    <td>
                      {roleName(p.role)}
                      {p.clientIds.length > 0 && (
                        <div className="soft">
                          {p.clientIds
                            .map((id) => clients.find((c) => c.id === id)?.name)
                            .filter(Boolean)
                            .join(', ')}
                        </div>
                      )}
                    </td>
                    <td>
                      {p.name !== me.person?.name && !me.person?.sample && (
                        <Button small kind="plain" onClick={() => void remove(p.id)}>
                          Remove
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {data.invites.map((i) => (
                  <tr key={i.email}>
                    <td className="soft">{i.email}</td>
                    <td>{roleName(i.role)}</td>
                    <td className="soft">Invited</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Loaded>
        {!me.accounts && (
          <p className="soft">
            This copy runs in your browser only, so there is no one to invite. The version on a
            server has sign-in and invitations.
          </p>
        )}
      </section>
      {inviting && (
        <Invite clients={clients} onClose={() => (setInviting(false), void team.refetch())} />
      )}
    </div>
  );
}

function Invite({
  clients,
  onClose,
}: {
  clients: readonly Client[];
  onClose: () => void;
}): ReactNode {
  const [role, setRole] = useState<Role>('analyst');
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setError(null);
    try {
      const { token } = await api.post<{ token: string }>('/team/invites', {
        email: new FormData(e.currentTarget).get('email'),
        role,
        clientIds: chosen,
      });
      setLink(`${location.origin}${location.pathname}#/join/${token}`);
    } catch (caught) {
      setError(messageOf(caught));
    }
  };
  if (link) {
    return (
      <Dialog
        title="Send them this link"
        onClose={onClose}
        actions={
          <Button
            kind="main"
            onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Copied'))}
          >
            Copy link
          </Button>
        }
      >
        <pre className="paste">{link}</pre>
        <p className="soft" style={{ marginTop: '0.75rem' }}>
          It works once, for seven days, and is only shown now.
        </p>
      </Dialog>
    );
  }
  return (
    <Dialog
      title="Invite someone"
      onClose={onClose}
      actions={
        <Button kind="main" type="submit" form="invite">
          Make a link
        </Button>
      }
    >
      <form id="invite" className="stack" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Their email</span>
          <input className="input" name="email" type="email" required autoFocus />
        </label>
        <label className="field">
          <span>Role</span>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLE_LIST.map((r) => (
              <option key={r.role} value={r.role}>
                {r.name}: {r.does.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="stack" style={{ border: 0, padding: 0, gap: '0.5rem' }}>
          <legend className="legend">
            {role === 'client' ? 'Which client are they?' : 'Limit them to some clients (optional)'}
          </legend>
          {clients.map((c) => (
            <label key={c.id} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(c.id)}
                onChange={() =>
                  setChosen(
                    chosen.includes(c.id) ? chosen.filter((x) => x !== c.id) : [...chosen, c.id],
                  )
                }
              />
              <span>{c.name}</span>
            </label>
          ))}
        </fieldset>
        {error && <Note tone="bad">{error}</Note>}
      </form>
    </Dialog>
  );
}
