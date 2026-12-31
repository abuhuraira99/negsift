/**
 * The demo workspace opens on answers prepared when the site was built, while the real database
 * loads behind them. The two hold the same rows with the same IDs, so nothing on screen changes
 * when the database takes over.
 */
type Answers = Record<string, unknown>;

const cache = new Map<string, Promise<Answers | null>>();

function load(name: string): Promise<Answers | null> {
  let file = cache.get(name);
  if (!file) {
    file = fetch(`../demo/${name}`)
      .then((r) =>
        r.ok && r.headers.get('content-type')?.includes('json')
          ? (r.json() as Promise<Answers>)
          : null,
      )
      .catch(() => null);
    cache.set(name, file);
  }
  return file;
}

export const hasPrepared = async (): Promise<boolean> => (await load('start.json')) !== null;

/** The prepared answer for a page's request, or undefined when only the database can say. */
export async function prepared(path: string): Promise<unknown> {
  const client = /^\/clients\/([0-9a-f-]{36})\//.exec(path)?.[1];
  const answers = await load(client ? `clients/${client}.json` : 'start.json');
  return answers?.[path];
}

export const forgetPrepared = (): void => cache.clear();
