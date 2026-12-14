import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export function createFileInventoryStore(filePath) {
  const absolutePath = resolve(filePath);
  let pendingSave = Promise.resolve();

  async function load() {
    let contents;
    try {
      contents = await readFile(absolutePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }

    try {
      return JSON.parse(contents);
    } catch (error) {
      throw new Error(`Inventory data could not be parsed at ${absolutePath}`, { cause: error });
    }
  }

  async function save(state) {
    const contents = JSON.stringify(state, null, 2);
    const saveOperation = pendingSave.then(async () => {
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(`${absolutePath}.tmp`, contents, 'utf8');
      await rename(`${absolutePath}.tmp`, absolutePath);
    });
    pendingSave = saveOperation.catch(() => {});
    await saveOperation;
  }

  return { load, save };
}