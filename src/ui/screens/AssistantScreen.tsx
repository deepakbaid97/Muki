import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMuki } from '../context/MukiContext';

const SUGGESTED_QUESTIONS = [
  'What did I promise Rahul?',
  'What was that idea I had about making physical products interactive?',
  'I have around three hours free today. What should I work on?',
  'What did I decide about my product pricing?',
  'What have I been postponing?',
];

export function AssistantScreen() {
  const {
    theme,
    assistantHistory,
    sendAssistantQuestion,
    clearAssistantHistory,
    openMemoryDetail,
    privacySettings,
  } = useMuki();

  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const c = theme.colors;

  const handleSend = async (customText?: string) => {
    const q = (customText ?? input).trim();
    if (!q || asking) return;
    setAsking(true);
    setInput('');
    try {
      await sendAssistantQuestion(q);
    } finally {
      setAsking(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={[styles.title, { color: c.textPrimary }]}>Ask Muki</Text>
            <Text style={[styles.subtitle, { color: c.textSecondary }]}>
              Answers strictly from your saved memories ·{' '}
              {privacySettings.cloudAiEnabled ? 'Cloud opt-in' : 'Local offline'}
            </Text>
          </View>
          {assistantHistory.length > 0 && (
            <Pressable
              onPress={clearAssistantHistory}
              style={[styles.clearBtn, { borderColor: c.border }]}
            >
              <Text style={[styles.clearBtnText, { color: c.textSecondary }]}>New thread</Text>
            </Pressable>
          )}
        </View>

        {assistantHistory.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.eyebrow, { color: c.textMuted }]}>TRY ASKING</Text>
            <View style={styles.promptGrid}>
              {SUGGESTED_QUESTIONS.map((q) => (
                <Pressable
                  key={q}
                  onPress={() => handleSend(q)}
                  style={[styles.promptChip, { backgroundColor: c.surface, borderColor: c.border }]}
                >
                  <Text style={[styles.promptText, { color: c.textPrimary }]}>{q}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <View style={styles.thread}>
            {assistantHistory.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <View
                  key={msg.id}
                  style={[
                    styles.bubble,
                    isUser
                      ? [styles.userBubble, { backgroundColor: c.accent }]
                      : [styles.assistantBubble, { backgroundColor: c.surface, borderColor: c.border }],
                  ]}
                >
                  {!isUser && (
                    <View style={styles.metaRow}>
                      <View
                        style={[
                          styles.statusDot,
                          {
                            backgroundColor: msg.insufficientEvidence ? c.warning : c.success,
                          },
                        ]}
                      />
                      <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                        {msg.insufficientEvidence
                          ? 'Insufficient local evidence'
                          : 'Grounded in your vault · Local offline'}
                      </Text>
                    </View>
                  )}

                  <Text
                    style={[
                      styles.msgText,
                      { color: isUser ? c.accentText : c.textPrimary },
                    ]}
                  >
                    {msg.text}
                  </Text>

                  {/* Confirmed vs Inferred Distinction */}
                  {!isUser && msg.confirmedFacts.length > 0 && (
                    <View style={[styles.subBox, { backgroundColor: c.bg, borderColor: c.border }]}>
                      <Text style={[styles.subEyebrow, { color: c.success }]}>
                        CONFIRMED FROM YOUR NOTES
                      </Text>
                      {msg.confirmedFacts.slice(0, 3).map((fact, i) => (
                        <Text key={i} style={[styles.subText, { color: c.textSecondary }]}>
                          • {fact}
                        </Text>
                      ))}
                    </View>
                  )}

                  {!isUser && msg.inferredInsights.length > 0 && (
                    <View style={[styles.subBox, { backgroundColor: c.accentSoft, borderColor: c.border }]}>
                      <Text style={[styles.subEyebrow, { color: c.accent }]}>
                        INFERRED / SUGGESTED
                      </Text>
                      {msg.inferredInsights.map((ins, i) => (
                        <Text key={i} style={[styles.subText, { color: c.textPrimary }]}>
                          • {ins}
                        </Text>
                      ))}
                    </View>
                  )}

                  {/* Clickable Source Citations */}
                  {!isUser && msg.citations.length > 0 && (
                    <View style={styles.citationsWrap}>
                      {msg.citations.map((cit) => (
                        <Pressable
                          key={cit.memoryId}
                          onPress={() => openMemoryDetail(cit.memoryId)}
                          style={[
                            styles.citationChip,
                            { backgroundColor: c.surfaceElevated, borderColor: c.border },
                          ]}
                        >
                          <Ionicons name="link-outline" size={12} color={c.accent} />
                          <Text style={[styles.citationText, { color: c.textPrimary }]}>
                            {cit.title}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Composer */}
      <View style={[styles.composerBar, { backgroundColor: c.surface, borderTopColor: c.border }]}>
        <View style={styles.composerInner}>
          <TextInput
            value={input}
            onChangeText={setInput}
            onSubmitEditing={() => handleSend()}
            placeholder="Ask about your tasks, promises, ideas, or decisions…"
            placeholderTextColor={c.textMuted}
            style={[
              styles.input,
              { backgroundColor: c.bg, borderColor: c.border, color: c.textPrimary },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send assistant question"
            onPress={() => handleSend()}
            disabled={!input.trim() || asking}
            style={[
              styles.sendBtn,
              { backgroundColor: input.trim() ? c.accent : c.surfaceElevated },
            ]}
          >
            <Ionicons
              name="arrow-up"
              size={18}
              color={input.trim() ? c.accentText : c.textMuted}
            />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    paddingBottom: 28,
    gap: 16,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  clearBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBox: {
    gap: 12,
    marginTop: 12,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  promptGrid: {
    gap: 10,
  },
  promptChip: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  promptText: {
    fontSize: 14,
    lineHeight: 20,
  },
  thread: {
    gap: 14,
  },
  bubble: {
    borderRadius: 18,
    padding: 16,
    gap: 10,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
  },
  assistantBubble: {
    alignSelf: 'stretch',
    borderWidth: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  metaLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  msgText: {
    fontSize: 15,
    lineHeight: 22,
  },
  subBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  subEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  subText: {
    fontSize: 12,
    lineHeight: 18,
  },
  citationsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  citationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  citationText: {
    fontSize: 12,
    fontWeight: '600',
  },
  composerBar: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingBottom: 92,
  },
  composerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 11,
    fontSize: 14,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
