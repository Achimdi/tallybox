import { useEffect, useId, useState } from 'react'
import type { ReceiptWatermark } from '@/domain/receiptWatermark'
import { ReceiptDocument } from '@/features/receipts/PrintReceipt'
import type { ReceiptData } from '@/features/receipts/receipt'
import { formatMoney } from '@/lib/money'

/** The printed width of an 80 mm roll receipt (72 mm), in CSS pixels. */
const RECEIPT_WIDTH = (72 * 96) / 25.4

interface WatermarkPreviewProps {
  businessName: string
  currencyCode: string
  logoUrl: string | null
  footer: string
  watermark: ReceiptWatermark | null
}

/** A short made-up receipt showing the settings as they are on screen, before saving. */
export function WatermarkPreview({
  businessName,
  currencyCode,
  logoUrl,
  footer,
  watermark,
}: WatermarkPreviewProps) {
  const captionId = useId()
  // On a narrow phone the receipt is drawn smaller, so all of it shows.
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    if (!frame || typeof ResizeObserver === 'undefined') return
    const fit = () => {
      const style = getComputedStyle(frame)
      const inner =
        frame.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      setZoom(Math.min(1, inner / RECEIPT_WIDTH))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [frame])
  const money = (minor: number) => formatMoney(minor, currencyCode)
  const receipt: ReceiptData = {
    businessName: businessName.trim() || 'Your business',
    branchName: null,
    address: null,
    phone: null,
    logoUrl,
    footer: footer.trim() || null,
    orderNumber: '#0001',
    offlineRef: null,
    dateTime: 'Example receipt',
    staffName: 'Staff',
    lines: [
      { name: 'First item', quantity: 2, unitPrice: money(50000), lineTotal: money(100000) },
      { name: 'Second item', quantity: 1, unitPrice: money(25000), lineTotal: money(25000) },
    ],
    itemCount: 3,
    total: money(125000),
    paymentMethod: 'Cash',
    paymentReference: null,
    customerName: null,
    customerPhone: null,
    voided: false,
    watermark,
  }
  return (
    <figure aria-labelledby={captionId} className="flex flex-col gap-2">
      <figcaption id={captionId} className="text-label text-ink">
        Preview
      </figcaption>
      <div
        ref={setFrame}
        className="overflow-hidden rounded-card border border-line bg-white px-3 py-4"
      >
        <div style={{ zoom }}>
          <ReceiptDocument receipt={receipt} paper="80mm" />
        </div>
      </div>
    </figure>
  )
}
