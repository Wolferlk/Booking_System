'use client'

import { useState } from 'react'
import { cn, getInitials } from '@/lib/utils'

const GRADIENTS = [
  'from-amber-400 to-orange-500', 'from-rose-400 to-pink-600', 'from-sky-400 to-blue-600',
  'from-emerald-400 to-teal-600', 'from-violet-400 to-indigo-600', 'from-fuchsia-400 to-purple-600',
  'from-lime-400 to-green-600', 'from-cyan-400 to-sky-600',
]

function hash(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** Staff photo (same one chat uses) with a coloured-initials fallback. */
export default function PersonAvatar({
  id, name, size = 28, className, title,
}: { id: string; name: string; size?: number; className?: string; title?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <span
      title={title ?? name}
      style={{ width: size, height: size }}
      className={cn(
        'relative inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 bg-gradient-to-br text-white font-bold',
        GRADIENTS[hash(id || name) % GRADIENTS.length],
        className,
      )}
    >
      {!failed && id ? (
        /* eslint-disable-next-line @next/next/no-img-element -- authenticated avatar route */
        <img
          src={`/api/chat/avatar/ops/${encodeURIComponent(id)}`}
          alt={name}
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span style={{ fontSize: Math.max(9, Math.round(size * 0.38)) }}>{getInitials(name || '?')}</span>
      )}
    </span>
  )
}
