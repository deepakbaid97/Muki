import React from 'react';
import { StyleSheet, View } from 'react-native';
import { PrivacySettings } from '../../../core/domain/types';
import { AiLabsSettingsSection } from '../../../features/ai-labs';
import { MukiTheme } from '../../theme/tokens';
import { SettingsSubHeader } from './SettingsPrimitives';

interface AiLabsSubViewProps {
  readonly theme: MukiTheme;
  readonly privacySettings: PrivacySettings;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onBack: () => void;
  readonly showToast: (msg: string) => void;
}

export function AiLabsSubView({
  theme,
  privacySettings,
  onUpdateSettings,
  onBack,
  showToast,
}: AiLabsSubViewProps) {
  return (
    <View style={styles.container}>
      <SettingsSubHeader
        theme={theme}
        title="AI Understanding"
        subtitle="Choose how Muki organizes your thoughts."
        onBack={onBack}
      />

      <AiLabsSettingsSection
        embedded
        theme={theme}
        privacySettings={privacySettings}
        onUpdatePrivacy={onUpdateSettings}
        onToast={showToast}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
  },
});
