import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MEMORY_CATEGORIES, MemoryCategory, SearchHit } from '../../core/domain/types';
import { useMuki } from '../context/MukiContext';

export function MemoryScreen() {
  const {
    theme,
    memories,
    people,
    projects,
    service,
    openMemoryDetail,
  } = useMuki();

  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<MemoryCategory | 'all'>('all');
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null);

  const c = theme.colors;

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchHits(null);
      return;
    }
    let cancelled = false;
    service.search(trimmed).then((hits) => {
      if (!cancelled) setSearchHits(hits);
    });
    return () => {
      cancelled = true;
    };
  }, [query, memories, service]);

  const displayedMemories =
    selectedCategory === 'all'
      ? memories
      : memories.filter((m) => m.category === selectedCategory);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerBlock}>
        <Text style={[styles.title, { color: c.textPrimary }]}>Memory</Text>
        <Text style={[styles.subtitle, { color: c.textSecondary }]}>
          Natural-language semantic & keyword search across everything you captured.
        </Text>
      </View>

      {/* Search Bar */}
      <View style={[styles.searchBox, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Ionicons name="search-outline" size={18} color={c.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search naturally… e.g. 'idea about physical products' or 'gifting'"
          placeholderTextColor={c.textMuted}
          style={[styles.searchInput, { color: c.textPrimary }]}
        />
        {query.length > 0 && (
          <Pressable onPress={() => setQuery('')}>
            <Ionicons name="close-circle" size={18} color={c.textMuted} />
          </Pressable>
        )}
      </View>

      {/* Search Results Mode */}
      {searchHits !== null ? (
        <View style={styles.listGap}>
          <Text style={[styles.eyebrow, { color: c.textMuted }]}>
            {searchHits.length} MATCH{searchHits.length === 1 ? '' : 'ES'} FOUND LOCALLY
          </Text>
          {searchHits.length === 0 ? (
            <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Text style={[styles.bodyText, { color: c.textSecondary }]}>
                No saved memories matched “{query}”. Try describing the idea or person differently.
              </Text>
            </View>
          ) : (
            searchHits.map((hit) => (
              <Pressable
                key={hit.memory.id}
                onPress={() => openMemoryDetail(hit.memory.id)}
                style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}
              >
                <View style={styles.rowBetween}>
                  <Text style={[styles.catBadge, { color: c.accent }]}>{hit.memory.category}</Text>
                  <Text style={[styles.matchPill, { color: c.textMuted }]}>
                    {hit.matchMode} match
                  </Text>
                </View>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{hit.memory.title}</Text>
                <Text style={[styles.bodyText, { color: c.textSecondary }]}>{hit.snippet}</Text>
              </Pressable>
            ))
          )}
        </View>
      ) : (
        <>
          {/* People & Projects quick hubs */}
          {(people.length > 0 || projects.length > 0) && (
            <View style={styles.hubsRow}>
              {people.length > 0 && (
                <View style={[styles.hubCard, { backgroundColor: c.surface, borderColor: c.border }]}>
                  <Text style={[styles.eyebrow, { color: c.textMuted }]}>PEOPLE</Text>
                  <View style={styles.chipWrap}>
                    {people.map((p) => (
                      <Pressable
                        key={p.id}
                        onPress={() => setQuery(p.name)}
                        style={[styles.entityChip, { backgroundColor: c.surfaceElevated }]}
                      >
                        <Ionicons name="person-outline" size={12} color={c.accent} />
                        <Text style={[styles.entityText, { color: c.textPrimary }]}>{p.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}

              {projects.length > 0 && (
                <View style={[styles.hubCard, { backgroundColor: c.surface, borderColor: c.border }]}>
                  <Text style={[styles.eyebrow, { color: c.textMuted }]}>PROJECTS</Text>
                  <View style={styles.chipWrap}>
                    {projects.map((p) => (
                      <Pressable
                        key={p.id}
                        onPress={() => setQuery(p.name)}
                        style={[styles.entityChip, { backgroundColor: c.surfaceElevated }]}
                      >
                        <Ionicons name="layers-outline" size={12} color={c.accent} />
                        <Text style={[styles.entityText, { color: c.textPrimary }]}>{p.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}
            </View>
          )}

          {/* Category Filter Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {(['all', ...MEMORY_CATEGORIES] as const).map((cat) => {
              const active = selectedCategory === cat;
              return (
                <Pressable
                  key={cat}
                  onPress={() => setSelectedCategory(cat)}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor: active ? c.accent : c.surface,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterText,
                      { color: active ? c.accentText : c.textSecondary },
                    ]}
                  >
                    {cat}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Memory Cards */}
          <View style={styles.listGap}>
            {displayedMemories.length === 0 ? (
              <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
                <Text style={[styles.bodyText, { color: c.textMuted }]}>
                  No memories in this view yet.
                </Text>
              </View>
            ) : (
              displayedMemories.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => openMemoryDetail(m.id)}
                  style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}
                >
                  <View style={styles.rowBetween}>
                    <View style={styles.rowGap}>
                      <Text style={[styles.catBadge, { color: c.accent }]}>{m.category}</Text>
                      {m.modality === 'voice' && (
                        <Ionicons name="mic-outline" size={13} color={c.textMuted} />
                      )}
                      {m.isDemoData && (
                        <Text style={[styles.sampleTag, { color: c.textMuted }]}>SAMPLE</Text>
                      )}
                    </View>
                    <Text style={[styles.dateText, { color: c.textMuted }]}>
                      {new Date(m.createdAt).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{m.title}</Text>
                  <Text numberOfLines={3} style={[styles.bodyText, { color: c.textSecondary }]}>
                    {m.content || 'Voice recording saved · awaiting transcription'}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    paddingBottom: 110,
    gap: 16,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  headerBlock: {
    gap: 4,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
  },
  hubsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  hubCard: {
    flex: 1,
    minWidth: 240,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  entityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  entityText: {
    fontSize: 12,
    fontWeight: '600',
  },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterPill: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  listGap: {
    gap: 10,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 6,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catBadge: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  sampleTag: {
    fontSize: 10,
    fontWeight: '700',
  },
  matchPill: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  dateText: {
    fontSize: 11,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 20,
  },
});
