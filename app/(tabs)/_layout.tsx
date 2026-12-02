import { Tabs, router } from "expo-router";
import { View, Text, ActivityIndicator, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/hooks/use-colors";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useAuth } from "@/lib/auth-context";
import { riderProfileIsComplete } from "@/lib/rider-profile-completeness";
import { useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

type TabBarIconProps = {
  name: React.ComponentProps<typeof MaterialIcons>["name"];
  color: ColorValue;
  focused: boolean;
};

function TabBarIcon({ name, color, focused }: TabBarIconProps) {
  return (
    <View style={{ alignItems: "center", justifyContent: "center" }}>
      <MaterialIcons name={name} size={22} color={color} />
      {focused && (
        <View
          style={{
            width: 4,
            height: 4,
            borderRadius: 2,
            backgroundColor: "#D4AF37",
            marginTop: 2,
          }}
        />
      )}
    </View>
  );
}

export default function TabLayout() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, riderProfile, loading, signingOut } = useAuth();
  const profileId = riderProfile?.id;
  const profileEligible = !!user?.uid
    // AuthProvider also supports legacy documents found by verified user_id.
    // Their document ID need not equal the UID; ownership still must match.
    && typeof profileId === 'string' && profileId.length > 0
    && riderProfile?.user_id === user.uid
    && riderProfileIsComplete(riderProfile);
  const [checkedSession, setCheckedSession] = useState<{ user: typeof user; profileId: typeof profileId } | null>(null);
  // Approval belongs to this session/profile, never to a previous Rider. Compare
  // during render so a changed identity cannot flash tabs before effects run.
  const onboardingChecked = !!checkedSession
    && checkedSession.user === user && checkedSession.profileId === profileId;
  const [activeRideCount, setActiveRideCount] = useState(0);

  useEffect(() => {
    if (!user?.uid) {
      setActiveRideCount(0);
      return;
    }
    const key = `activeRideCount:${user.uid}`;
    const readCount = async () => {
      const stored = await AsyncStorage.getItem(key);
      const count = Number.parseInt(stored ?? '0', 10);
      setActiveRideCount(Number.isFinite(count) ? Math.max(0, count) : 0);
    };
    readCount().catch(() => setActiveRideCount(0));
    const interval = setInterval(() => { readCount().catch(() => {}); }, 1000);
    return () => clearInterval(interval);
  }, [user?.uid]);

  useEffect(() => {
    let cancelled = false;
    // Recheck transitions, not object replacements from same-session photo or
    // complete-profile updates: those must not unmount the editor and its drafts.
    setCheckedSession(null);
    if (loading || signingOut) return () => { cancelled = true; };

    void (async () => {
      const seen = await AsyncStorage.getItem('hasSeenOnboarding');
      if (cancelled) return;
      if (!seen) {
        router.replace('/onboarding' as any);
        return;
      }
      if (!user) {
        router.replace('/login' as any);
        return;
      } else if (!profileEligible) {
        // Never allow phone or Google sign-in to bypass the required account
        // identity fields. The completion screen persists these server-side.
        router.replace('/complete-profile' as any);
        return;
      }
      setCheckedSession({ user, profileId });
    })();
    return () => { cancelled = true; };
  }, [user, profileId, profileEligible, loading, signingOut]);

  // AuthProvider renders this lightweight shell before it revokes Firebase
  // authentication. It unmounts the tabs and native Home map once, instead of
  // allowing the Home screen to flash repeatedly during the redirect.
  if (signingOut) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color="#D4AF37" />
        <Text style={{ color: colors.muted, marginTop: 14, fontSize: 14 }}>Signing out safely…</Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color="#D4AF37" />
      </View>
    );
  }

  if (!profileEligible) return null;
  if (!user || !onboardingChecked || !riderProfileIsComplete(riderProfile)) return null;
  const bottomPadding = Math.max(insets.bottom, 12);
  const tabBarHeight = 70 + bottomPadding;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: "#D4AF37",
        tabBarInactiveTintColor: colors.muted,
        headerShown: false,
        tabBarStyle: {
          paddingTop: 10,
          paddingBottom: bottomPadding,
          height: tabBarHeight,
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 0.5,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: "500",
          marginTop: 4,
        },
        tabBarIconStyle: {
          marginBottom: 0,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarBadge: activeRideCount > 0 ? activeRideCount : undefined,
          tabBarBadgeStyle: { backgroundColor: "#D4AF37", color: colors.background, fontWeight: "700" },
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="home" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: "History",
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="access-time" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="person" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: "Wallet",
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="account-balance-wallet" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen name="support" options={{ href: null }} />
      <Tabs.Screen name="activity" options={{ href: null }} />
      <Tabs.Screen name="account" options={{ href: null }} />
    </Tabs>
  );
}
