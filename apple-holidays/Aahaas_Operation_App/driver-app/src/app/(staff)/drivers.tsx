/**
 * Drivers & vehicles — the registry from ops.aahaas.com → Ground → Drivers, searchable.
 *
 * Counted the way the web counts (QA OD0046): the web "Drivers" figure is the
 * INDEPENDENT drivers only (no vendor), active and inactive together. Vendors'
 * drivers live on the web's Vendors page, so they get their own tab here
 * instead of being mixed into the same number. Vehicles is the web's
 * "All Vehicles" tab (QA OD0054).
 */
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorBox, H1, IconButton, Ionicons, Pill, Row } from '@/components/ui';
import { FLAG } from '@/lib/status';
import { C, R, S, shadow } from '@/lib/theme';
import { imgUrl, web } from '@/lib/web';

interface DriverRow {
  id: string; name: string; phone: string; email: string | null; isActive: boolean; country: string | null; photoUrl: string | null
  vendorId?: string | null
  vehicle: { type: string; plateNo: string; capacity: number; brand: string | null; model: string | null; vendor?: { name: string } | null } | null
}
interface VehicleRow {
  id: string; type: string; plateNo: string; capacity: number; brand: string | null; model: string | null; isActive: boolean
  photoOutside: string | null; photoInside: string | null
  driver: { id: string; name: string; phone: string } | null
  vendor: { id: string; name: string } | null
}
type Tab = 'drivers' | 'vendor' | 'vehicles';

export default function Drivers() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'vehicles' ? 'vehicles' : 'drivers');
  useEffect(() => { if (params.tab === 'vehicles' || params.tab === 'vendor' || params.tab === 'drivers') setTab(params.tab); }, [params.tab]);
  const [rows, setRows] = useState<DriverRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRow[] | null>(null);
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [d, v] = await Promise.all([
        web<DriverRow[]>('ground/drivers'),
        web<VehicleRow[]>('ground/vehicles?all=1').catch(() => null),
      ]);
      setRows(d); if (v) setVehicles(v); setError(null);
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { if (!rows.length) load(); }, [load, rows.length]));

  const indep = useMemo(() => rows.filter(d => !d.vendorId), [rows]);
  const vendorDrivers = useMemo(() => rows.filter(d => !!d.vendorId), [rows]);
  const s = q.trim().toLowerCase();

  const driverList = useMemo(() => {
    const base = tab === 'vendor' ? vendorDrivers : indep;
    return base.filter(d => (showInactive || d.isActive) && (!s || [d.name, d.phone, d.vehicle?.plateNo, d.vehicle?.vendor?.name].some(v => v?.toLowerCase().includes(s))));
  }, [tab, indep, vendorDrivers, showInactive, s]);

  const vehicleList = useMemo(() => (vehicles ?? []).filter(v =>
    (showInactive || v.isActive) && (!s || [v.plateNo, v.type, v.brand, v.model, v.vendor?.name, v.driver?.name, v.driver?.phone].some(x => x?.toLowerCase().includes(s)))),
  [vehicles, showInactive, s]);

  const base = tab === 'vendor' ? vendorDrivers : indep;
  const activeCount = tab === 'vehicles' ? (vehicles ?? []).filter(v => v.isActive).length : base.filter(d => d.isActive).length;
  const totalCount = tab === 'vehicles' ? (vehicles ?? []).length : base.length;
  const shown = tab === 'vehicles' ? vehicleList.length : driverList.length;
  const noun = tab === 'vehicles' ? 'vehicles' : tab === 'vendor' ? 'vendor drivers' : 'drivers';

  const TABS: { key: Tab; label: string; count: number | null }[] = [
    { key: 'drivers', label: 'Drivers', count: rows.length ? indep.length : null },
    { key: 'vendor', label: 'Vendor drivers', count: rows.length ? vendorDrivers.length : null },
    { key: 'vehicles', label: 'Vehicles', count: vehicles ? vehicles.length : null },
  ];

  const header = (
    <View style={{ padding: S.lg, gap: S.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <H1>Drivers & vehicles</H1>
        <Row gap={S.sm}>
          <IconButton icon="map" label="Live drivers map" onPress={() => router.push('/live')} />
          <IconButton icon="file-tray-full" label="Driver requests" onPress={() => router.push('/inbox')} />
        </Row>
      </Row>
      <View style={{ flexDirection: 'row', backgroundColor: C.cardHi, borderRadius: R.md, padding: 4 }}>
        {TABS.map(t => {
          const on = tab === t.key;
          return (
            <Pressable key={t.key} onPress={() => setTab(t.key)} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: R.sm + 2, backgroundColor: on ? C.card : 'transparent', ...(on ? shadow : null) }}>
              <Text style={{ color: on ? C.text : C.sub, fontWeight: on ? '900' : '700', fontSize: 13 }} numberOfLines={1}>{t.label}</Text>
              <Text style={{ color: on ? C.red : C.dim, fontWeight: '800', fontSize: 12 }}>{t.count ?? '–'}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm, backgroundColor: C.card, borderRadius: R.md, borderWidth: 1, borderColor: C.line, paddingHorizontal: S.lg }}>
        <Ionicons name="search" size={18} color={C.sub} />
        <TextInput value={q} onChangeText={setQ} placeholder={tab === 'vehicles' ? 'Plate, type, brand, driver' : 'Name, phone or plate'} placeholderTextColor={C.dim}
          autoCorrect={false} style={{ flex: 1, color: C.text, paddingVertical: 12, fontSize: 15 }} />
        {!!q && <Ionicons name="close-circle" size={20} color={C.dim} onPress={() => setQ('')} accessibilityLabel="Clear search" />}
      </View>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={{ color: C.dim, fontSize: 12 }}>
          {s ? `${shown} found · ` : ''}{activeCount} active · {totalCount} {noun} in all
        </Text>
        <Pressable onPress={() => setShowInactive(v => !v)} hitSlop={8}><Text style={{ color: C.red, fontWeight: '700', fontSize: 12 }}>{showInactive ? 'Hide inactive' : 'Show inactive'}</Text></Pressable>
      </Row>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
      {header}
      {error && <View style={{ paddingHorizontal: S.lg }}><ErrorBox message={error} onRetry={load} /></View>}
      {tab === 'vehicles' ? (
        <FlatList data={vehicleList} keyExtractor={v => v.id} contentContainerStyle={{ padding: S.lg, paddingTop: 0, gap: S.md, paddingBottom: 120 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.sub} />}
          ListEmptyComponent={!loading ? <Text style={{ color: C.sub, textAlign: 'center', marginTop: S.xl }}>{vehicles ? 'No vehicles match.' : 'Vehicles could not be loaded. Pull down to try again.'}</Text> : null}
          renderItem={({ item: v }) => {
            const photo = imgUrl(v.photoOutside) ?? imgUrl(v.photoInside);
            return (
              <Pressable disabled={!v.driver} onPress={() => v.driver && router.push({ pathname: '/driver/[id]', params: { id: v.driver.id } })}
                style={[{ flexDirection: 'row', gap: S.md, backgroundColor: C.card, borderRadius: R.md, padding: S.md, borderWidth: 1, borderColor: C.line, alignItems: 'center', opacity: v.isActive ? 1 : 0.55 }, shadow]}>
                {photo ? <Image alt="" source={{ uri: photo }} style={{ width: 64, height: 54, borderRadius: R.sm }} contentFit="cover" /> : (
                  <View style={{ width: 64, height: 54, borderRadius: R.sm, backgroundColor: C.blueSoft, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="car-sport" size={26} color={C.blue} /></View>
                )}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: C.text, fontWeight: '800' }} numberOfLines={1}>{v.plateNo}</Text>
                  <Text style={{ color: C.sub, fontSize: 13 }} numberOfLines={1}>{[v.brand, v.model].filter(Boolean).join(' ') || v.type} · {v.capacity} seats</Text>
                  <Text style={{ color: C.sub, fontSize: 13 }} numberOfLines={1}>{v.driver ? `Driver: ${v.driver.name}` : 'No driver linked'}{v.vendor ? ` · ${v.vendor.name}` : ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Pill text={v.vendor ? 'Vendor' : 'Independent'} tone={v.vendor ? 'blue' : 'dim'} />
                  {!v.isActive && <Pill text="Inactive" />}
                </View>
              </Pressable>
            );
          }} />
      ) : (
        <FlatList data={driverList} keyExtractor={d => d.id} contentContainerStyle={{ padding: S.lg, paddingTop: 0, gap: S.md, paddingBottom: 120 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.sub} />}
          ListEmptyComponent={!loading ? <Text style={{ color: C.sub, textAlign: 'center', marginTop: S.xl }}>No {noun} match.</Text> : null}
          renderItem={({ item: d }) => (
            <Pressable onPress={() => router.push({ pathname: '/driver/[id]', params: { id: d.id } })}
              style={[{ flexDirection: 'row', gap: S.md, backgroundColor: C.card, borderRadius: R.md, padding: S.md, borderWidth: 1, borderColor: C.line, alignItems: 'center', opacity: d.isActive ? 1 : 0.55 }, shadow]}>
              {imgUrl(d.photoUrl) ? <Image alt="" source={{ uri: imgUrl(d.photoUrl)! }} style={{ width: 54, height: 54, borderRadius: 27 }} /> : (
                <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="person" size={26} color={C.red} /></View>
              )}
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: C.text, fontWeight: '800' }} numberOfLines={1}>{d.name}</Text>
                <Text style={{ color: C.sub, fontSize: 13 }}>{d.phone}</Text>
                {d.vehicle && <Text style={{ color: C.sub, fontSize: 13 }} numberOfLines={1}>{d.vehicle.plateNo} · {[d.vehicle.brand, d.vehicle.model].filter(Boolean).join(' ') || d.vehicle.type} · {d.vehicle.capacity} seats</Text>}
                {tab === 'vendor' && d.vehicle?.vendor?.name ? <Text style={{ color: C.blue, fontSize: 12, fontWeight: '700' }} numberOfLines={1}>{d.vehicle.vendor.name}</Text> : null}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text>{FLAG[d.country ?? ''] ?? ''}</Text>
                {!d.isActive && <Pill text="Inactive" />}
              </View>
            </Pressable>
          )} />
      )}
    </SafeAreaView>
  );
}
