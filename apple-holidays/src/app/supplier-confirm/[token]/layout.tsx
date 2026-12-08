import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Booking confirmation · Xác nhận đặt dịch vụ',
  robots: { index: false, follow: false },
}

export default function SupplierConfirmLayout({ children }: { children: React.ReactNode }) {
  return children
}
