// Development only: fills an empty database with demo shoots, using sample images
// downloaded into private storage.   npm run seed
import { TMP_DIR, isProd } from './config'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { isEnabled } from './features'
import { invoiceStore, recordPayment } from './features/invoices'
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

function seedInvoices() {
  if (!isEnabled('invoices') || invoiceStore.allInvoices().length > 0) return
  const shoot = (title: string) => store.allShoots().find((s) => s.title === title)?.id ?? null
  const base = { currency: (process.env.CURRENCY || 'CAD').toUpperCase(), tax_rate_bps: 500, tax_label: 'GST', notes: '' }

  const harbour = invoiceStore.createInvoice(
    { ...base, client_email: 'client1@example.com', shoot_id: shoot('Harbour Engagement'), due_date: '2026-12-15',
      notes: 'Thank you! E-transfer to payments@example.com or pay by card below.' },
    [
      { description: 'Engagement session, 2 hours', quantity: 1, unit_amount: 45_000 },
      { description: 'Additional edited images', quantity: 10, unit_amount: 1_500 },
    ]
  )
  invoiceStore.markSent(harbour.id)

  const headshots = invoiceStore.createInvoice(
    { ...base, client_email: 'client2@example.com', shoot_id: shoot('Studio Headshots'), due_date: '2026-10-30' },
    [{ description: 'Corporate headshots', quantity: 6, unit_amount: 12_500 }]
  )
  invoiceStore.markSent(headshots.id)
  const { total } = invoiceStore.totals(invoiceStore.findInvoice(headshots.id)!)
  recordPayment({ invoiceId: headshots.id, amount: total, currency: base.currency, method: 'manual', note: 'e-Transfer' })

  invoiceStore.createInvoice(
    { ...base, client_email: 'client1@example.com', shoot_id: shoot('Harbour Engagement'), due_date: '2027-01-15' },
    [{ description: 'Wedding day coverage, deposit', quantity: 1, unit_amount: 100_000 }]
  )
  console.log('\nSeeded invoices: one unpaid (client1), one paid (client2), one draft')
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

  seedInvoices()
  console.log('\nSeeded: portfolio, "Harbour Engagement" → client1@example.com, "Studio Headshots" → client2@example.com')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
