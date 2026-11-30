/**
 * Ops view: drivers on the road (map + list), who has not started, km today.
 *
 * QA OD0044 / OD0053 / OD0059 / OD0060 — every way in (Drivers → map icon,
 * More → Live drivers, Home → Drivers driving, Home → Live map) opens this
 * screen, and on Android it closed the app: it drew Google's native map, which
 * crashes on start when the build carries no Google Maps key. Android now draws
 * the free OpenStreetMap map (components/open-map.tsx); if that cannot load the
 * list still works, and the ErrorBoundary below turns any other failure into a
 * "try again" screen instead of a crash.
 */
import { router, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from '@/components/map-view';
import { OpenMap } from '@/components/open-map';
import { nativeMapAvailable } from '@/components/route-map';
import { Card, ErrorBox, H1, IconButton, Ionicons, Label, Loading, P, Pill, Row, Screen, Stat } from '@/components/ui';
import { useLoad } from '@/hooks/use-load';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { reasonOf } from '@/lib/pause';
import { C, R, S } from '@/lib/theme';

interface LiveRow {
  dayId: string; driverName: string; driverPhone: string | null; vehicle: string | null; bookingRef: string
  status: string; startedAt: string; endedAt: string | null; km: number; tripKm: number
  lastLat: number | null; lastLng: number | null; lastSpeedKmh: number | null; lastPingAt: string | null; silent: boolean
  /** on a break right now; `moving` = the car is driving although paused */
  paused?: { reason: string; note: string | null; plannedMin: number | null; since: string; moving: boolean } | null
}
interface Live {
  driving: LiveRow[]; finishedToday: LiveRow[]
  notStarted: { driverId: string; driverName: string; driverPhone: string | null; bookingRef: string; firstTime: string | null; usesApp: boolean }[]
  totals: { driving: number; kmToday: number; pendingRequests: number; pendingChecks: number; appDrivers: number }
}

export default function LiveBoard() {
  const { data, error, loading, refreshing, reload, silent } = useLoad<Live>('/api/mobile/staff/live');
  const [selected, setSelected] = useState<string | null>(null);
  const [track, setTrack] = useState<{ latitude: number; longitude: number }[]>([]);
  const [mapFailed, setMapFailed] = useState(false);
  const map = useRef<MapView>(null);

  useEffect(() => { const id = setInterval(silent, 30_000); return () => clearInterval(id); }, [silent]);
  useEffect(() => {
    if (!selected) { setTrack([]); return; }
    api<{ points: { lat: number; lng: number }[] }>(`/api/mobile/staff/track/${selected}`)
      .then(r => setTrack(r.points.map(p => ({ latitude: p.lat, longitude: p.lng })))).catch(() => setTrack([]));
  }, [selected]);

  const pins = useMemo(() => (data?.driving ?? []).filter(d => d.lastLat != null && d.lastLng != null), [data]);
  useEffect(() => {
    if (pins.length && map.current) {
      map.current.fitToCoordinates(pins.map(p => ({ latitude: p.lastLat!, longitude: p.lastLng! })), { edgePadding: { top: 60, bottom: 60, left: 60, right: 60 }, animated: true });
    }
  }, [pins.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !data) return <Screen><Loading /></Screen>;

  return (
    <Screen refreshing={refreshing} onRefresh={reload}>
      <Row style={{ justifyContent: 'space-between' }}>
        <H1>Live drivers</H1>
        <IconButton icon="file-tray-full" badge={(data?.totals.pendingRequests ?? 0) + (data?.totals.pendingChecks ?? 0)} onPress={() => router.push('/inbox')} />
      </Row>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && (
        <>
          <Row gap={S.md}>
            <Stat value={data.totals.driving} label="driving now" icon="car-sport" color={C.green} />
            <Stat value={data.totals.kmToday} label="km today" icon="speedometer" color={C.gold} />
            <Stat value={data.notStarted.length} label="not started" icon="time" color={data.notStarted.length ? C.amber : C.text} />
          </Row>

          <View style={{ height: 300, borderRadius: R.md, overflow: 'hidden', borderWidth: 1, borderColor: C.line }}>
            {/* Android without a Google key: the free OpenStreetMap map (no key, no cost). */}
            {Platform.OS === 'android' && !nativeMapAvailable && mapFailed ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: S.sm, backgroundColor: C.cardHi, padding: S.lg }}>
                <Ionicons name="cloud-offline-outline" size={32} color={C.dim} />
                <Text style={{ color: C.sub, textAlign: 'center' }}>The map could not load (no internet?). The drivers are listed below.</Text>
                <Text style={{ color: C.red, fontWeight: '800' }} onPress={() => setMapFailed(false)}>Try the map again</Text>
              </View>
            ) : Platform.OS === 'android' && !nativeMapAvailable ? (
              <OpenMap
                onFail={() => setMapFailed(true)}
                style={{ flex: 1 }}
                initial={{ lat: 7.87, lng: 80.77, zoom: 6.5 }}
                onPinPress={setSelected}
                state={{
                  pins: pins.map(d => ({ id: d.dayId, lat: d.lastLat!, lng: d.lastLng!, color: d.silent ? '#F59E0B' : '#16A34A', label: `${d.driverName} · ${d.bookingRef} · ${d.km} km · ${ago(d.lastPingAt)}` })),
                  line: track.map(p => ({ lat: p.latitude, lng: p.longitude })),
                  camera: 'fit',
                }}
              />
            ) : (
            <MapView ref={map} style={{ flex: 1 }} initialRegion={{ latitude: 7.87, longitude: 80.77, latitudeDelta: 4, longitudeDelta: 4 }} userInterfaceStyle="dark">
              {pins.map(d => (
                <Marker key={d.dayId} coordinate={{ latitude: d.lastLat!, longitude: d.lastLng! }} pinColor={d.silent ? 'orange' : 'green'}
                  title={d.driverName} description={`${d.bookingRef} · ${d.km} km · ${ago(d.lastPingAt)}`} onPress={() => setSelected(d.dayId)} />
              ))}
              {track.length > 1 && <Polyline coordinates={track} strokeColor={C.red} strokeWidth={4} />}
            </MapView>
            )}
          </View>

          <Label>On the road ({data.driving.length})</Label>
          {data.driving.length === 0 && <P>Nobody is driving right now.</P>}
          {data.driving.map(d => (
            <Card key={d.dayId} onPress={() => setSelected(d.dayId === selected ? null : d.dayId)} style={{ gap: 4, borderColor: d.dayId === selected ? C.gold : C.line }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ color: C.text, fontWeight: '800', fontSize: 16, flex: 1 }}>{d.driverName}</Text>
                {d.paused ? (
                  <Pill icon={d.paused.moving ? 'car-sport' : 'pause'}
                    text={d.paused.moving ? 'Paused · moving' : `${reasonOf(d.paused.reason).label} · ${Math.max(0, Math.round((Date.now() - new Date(d.paused.since).getTime()) / 60_000))}m`}
                    tone={d.paused.moving || d.paused.reason === 'VEHICLE' ? 'red' : 'blue'} />
                ) : (
                  <Pill text={d.silent ? `No GPS ${ago(d.lastPingAt)}` : d.lastSpeedKmh != null ? `${d.lastSpeedKmh} km/h` : 'Live'} tone={d.silent ? 'gold' : 'green'} />
                )}
              </Row>
              <Text style={{ color: C.sub }}>{d.bookingRef} · {d.vehicle ?? '—'}</Text>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ color: C.text }}><Text style={{ fontWeight: '800' }}>{d.km}</Text> km today · {d.tripKm} km trip</Text>
                {d.driverPhone && <Ionicons name="call" size={22} color={C.green} onPress={() => Linking.openURL(`tel:${d.driverPhone}`)} />}
              </Row>
            </Card>
          ))}

          <Label>Not started today ({data.notStarted.length})</Label>
          {data.notStarted.map(n => (
            <Card key={n.driverId} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>{n.driverName}</Text>
                {n.driverPhone && <Ionicons name="call" size={22} color={C.green} onPress={() => Linking.openURL(`tel:${n.driverPhone}`)} />}
              </Row>
              <Text style={{ color: C.sub }}>{n.bookingRef} · first pickup {n.firstTime ?? '—'} · {n.usesApp ? 'on the app' : 'not on the app'}</Text>
            </Card>
          ))}

          {data.finishedToday.length > 0 && <Label>Finished today ({data.finishedToday.length})</Label>}
          {data.finishedToday.map(d => (
            <Card key={d.dayId} onPress={() => setSelected(d.dayId)}>
              <Text style={{ color: C.text }}>{d.driverName} · {d.bookingRef} · <Text style={{ fontWeight: '800' }}>{d.km} km</Text></Text>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}

/** Any render error on this screen shows here instead of closing the app. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between' }}>
        <H1>Live drivers</H1>
        <IconButton icon="close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />
      </Row>
      <ErrorBox message={`The live map hit a problem: ${error.message}`} onRetry={retry} />
    </Screen>
  );
}
