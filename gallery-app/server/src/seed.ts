// Development only: fills an empty database with demo shoots, using sample images
// downloaded into private storage.   npm run seed
import { TMP_DIR, isProd } from './config'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { saveFile, sniffImageType } from './files'
import * as store from './store'

async function download(picsumId: number): Promise<{ key: string; size: number; type: string }> {
  const res = await fetch(`https://picsum.photos/id/${picsumId}/1600/1067`)
  if (!res.ok) throw new Error(`Download failed (${res.status}) for picsum ${picsumId}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const type = sniffImageType(buf)
  if (!type) throw new Error(`picsum ${picsumId} is not an image`)
  const tmp = path.join(TMP_DIR, crypto.randomUUID())
  fs.writeFileSync(tmp, buf)
  return { key: saveFile(tmp), size: buf.length, type }
}

async function addPhotos(shootId: string | null, ids: number[], prefix: string) {
  for (const [i, id] of ids.entries()) {
    let f
    try {
      f = await download(id)
    } catch (err) {
      console.warn(`\nSkipping sample image: ${(err as Error).message}`)
      continue
    }
    store.insertPhoto({
      shoot_id: shootId,
      title: `${prefix} ${i + 1}`,
      file_key: f.key,
      content_type: f.type,
      size: f.size,
      original_name: `${prefix.toLowerCase().replace(/\s+/g, '-')}-${i + 1}.jpg`,
    })
    process.stdout.write('.')
  }
}

// Safe to re-run: each part is only added if it's missing.
async function seedShoot(title: string, description: string, date: string, ids: number[], prefix: string, client: string) {
  const shoot = store.allShoots().find((s) => s.title === title) ?? store.insertShoot({ title, description, date })
  if (store.photoCount(shoot.id) === 0) await addPhotos(shoot.id, ids, prefix)
  store.addShare(shoot.id, client)
}

async function main() {
  if (isProd) throw new Error('Refusing to seed demo data in production')

  if (store.photosFor(null).length === 0) {
    await addPhotos(null, [1001, 1002, 1003, 1004, 1005, 1006, 1008, 1009, 1010], 'Portfolio')
  }
  await seedShoot('Harbour Engagement', 'Golden-hour engagement session at the waterfront.', '2026-09-14',
    [1020, 1021, 1022, 1023, 1024, 1025], 'Harbour', 'client1@example.com')
  await seedShoot('Studio Headshots', 'Corporate headshots for the leadership team.', '2026-10-02',
    [1027, 1029, 1035, 1036, 1037, 1038], 'Headshot', 'client2@example.com')

  console.log('\nSeeded: portfolio, "Harbour Engagement" → client1@example.com, "Studio Headshots" → client2@example.com')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
