import {
  Bike, BusFront, Camera, Car, Footprints, Hotel, MapPin, Plane, Ship, Sparkles, Star, Ticket, TrainFront, UserCheck, Utensils,
  type LucideIcon,
} from 'lucide-react'
import type { TypeColor, TypeIcon } from '@/lib/service-type-list'

export const TYPE_ICON: Record<TypeIcon, LucideIcon> = {
  pin: MapPin, car: Car, bus: BusFront, boat: Ship, train: TrainFront, plane: Plane, bike: Bike, walk: Footprints,
  ticket: Ticket, camera: Camera, food: Utensils, spa: Sparkles, hotel: Hotel, guide: UserCheck, star: Star,
}

/** Same three parts as the built-in strips on the movement card. */
export const TYPE_LOOK: Record<TypeColor, { bg: string; iconBg: string; iconColor: string }> = {
  blue:   { bg: 'bg-blue-400',   iconBg: 'bg-blue-100',   iconColor: 'text-blue-600' },
  green:  { bg: 'bg-green-400',  iconBg: 'bg-green-100',  iconColor: 'text-green-600' },
  teal:   { bg: 'bg-teal-400',   iconBg: 'bg-teal-100',   iconColor: 'text-teal-600' },
  purple: { bg: 'bg-purple-400', iconBg: 'bg-purple-100', iconColor: 'text-purple-600' },
  amber:  { bg: 'bg-amber-400',  iconBg: 'bg-amber-100',  iconColor: 'text-amber-600' },
  orange: { bg: 'bg-orange-400', iconBg: 'bg-orange-100', iconColor: 'text-orange-600' },
  indigo: { bg: 'bg-indigo-400', iconBg: 'bg-indigo-100', iconColor: 'text-indigo-600' },
  red:    { bg: 'bg-red-400',    iconBg: 'bg-red-100',    iconColor: 'text-red-600' },
  gray:   { bg: 'bg-slate-300',  iconBg: 'bg-slate-100',  iconColor: 'text-slate-500' },
}
