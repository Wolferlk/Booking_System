import { useEffect, useId, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { C, R, S } from '@/lib/theme';
import { popBannerHost, pushBannerHost, WaBanner } from './wa-banner';
import { Ionicons } from './ui';

/** Pull this far (or flick this fast) and the sheet closes. */
const CLOSE_DISTANCE = 110;
const CLOSE_VELOCITY = 900;

/**
 * Bottom sheet used for every confirm / form on the company side.
 *
 * - Swipe down to close (QA OD0062 / OD0063): drag the handle or title from
 *   anywhere, or drag the content once it is scrolled to the top.
 * - A React Native Modal is its own native window, drawn above everything in
 *   the app — including the in-app WhatsApp banner, which then showed cut off
 *   behind the dim overlay (QA OD0057). While a sheet is open it hosts the
 *   banner itself, so the banner is always on top.
 */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const host = useId();
  const { height } = useWindowDimensions();
  const y = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const startedAtTop = useSharedValue(true);

  useEffect(() => {
    if (!open) return;
    y.value = 0;
    pushBannerHost(host);
    return () => popBannerHost(host);
  }, [open, host, y]);

  const finish = (v: number, vy: number) => {
    'worklet';
    if (v > CLOSE_DISTANCE || vy > CLOSE_VELOCITY) {
      y.value = withTiming(height, { duration: 180 }, done => { if (done) scheduleOnRN(onClose); });
    } else {
      y.value = withSpring(0, { damping: 20, stiffness: 220 });
    }
  };

  // Handle + title: always drags the sheet.
  const grab = Gesture.Pan()
    .activeOffsetY([-8, 8])
    .onUpdate(g => { y.value = Math.max(0, g.translationY); })
    .onEnd(g => finish(g.translationY, g.velocityY));

  // Content: drags the sheet only when the list is already at the top and the
  // finger moves down; otherwise the ScrollView scrolls as normal.
  const scroll = Gesture.Native();
  const body = Gesture.Pan()
    .activeOffsetY(14)
    .failOffsetX([-24, 24])
    .simultaneousWithExternalGesture(scroll)
    .onStart(() => { startedAtTop.value = scrollY.value <= 1; })
    .onUpdate(g => { if (startedAtTop.value) y.value = Math.max(0, g.translationY); })
    .onEnd(g => { if (startedAtTop.value) finish(g.translationY, g.velocityY); else y.value = withSpring(0); });

  const onScroll = useAnimatedScrollHandler(e => { scrollY.value = e.contentOffset.y; });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const dim = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, y.value / (height * 0.6)) }));

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      {/* Gestures inside a Modal need their own root on Android. */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Animated.View style={[{ flex: 1 }, dim]}>
            <Pressable style={{ flex: 1, backgroundColor: 'rgba(14,21,37,0.45)' }} onPress={onClose} accessibilityLabel="Close" />
          </Animated.View>
          <Animated.View style={[{ backgroundColor: C.card, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, maxHeight: '88%', paddingBottom: 34 }, slide]}>
            <GestureDetector gesture={grab}>
              <View>
                <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 2 }}><View style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} /></View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: S.xl, paddingVertical: S.md }}>
                  <Text style={{ color: C.text, fontSize: 19, fontWeight: '800', flex: 1 }}>{title}</Text>
                  <Ionicons name="close-circle" size={28} color={C.dim} onPress={onClose} accessibilityLabel="Close" />
                </View>
              </View>
            </GestureDetector>
            <GestureDetector gesture={body}>
              <Animated.View style={{ flexShrink: 1 }}>
                <GestureDetector gesture={scroll}>
                  <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingHorizontal: S.xl, gap: S.md, paddingBottom: S.lg }} keyboardShouldPersistTaps="handled">
                    {children}
                  </Animated.ScrollView>
                </GestureDetector>
              </Animated.View>
            </GestureDetector>
          </Animated.View>
        </KeyboardAvoidingView>
        {open && <WaBanner host={host} beforeOpen={onClose} />}
      </GestureHandlerRootView>
    </Modal>
  );
}
