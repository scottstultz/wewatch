package com.wewatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.transaction.annotation.Transactional;

import com.wewatch.api.dto.MarkEpisodesRequest.SeasonEpisodes;
import com.wewatch.api.model.EpisodeProgress;
import com.wewatch.api.model.Title;
import com.wewatch.api.model.TitleType;
import com.wewatch.api.model.TmdbCacheKey;
import com.wewatch.api.model.TmdbEpisodeCache;
import com.wewatch.api.model.WatchStatus;
import com.wewatch.api.model.WatchlistEntry;
import com.wewatch.api.repository.EpisodeProgressRepository;
import com.wewatch.api.repository.TmdbEpisodeCacheRepository;

class EpisodeProgressServiceTest {

	private EpisodeProgressRepository episodeProgressRepository;
	private WatchlistEntryService watchlistEntryService;
	private TitleService titleService;
	private TmdbEpisodeCacheRepository episodeCacheRepository;
	private EpisodeProgressService service;

	private static final Instant EPOCH = Instant.EPOCH;

	// Fixed "today" for deterministic air-date comparisons.
	private static final LocalDate TODAY = LocalDate.of(2026, 7, 3);
	private static final Clock FIXED_CLOCK =
		Clock.fixed(TODAY.atStartOfDay(ZoneOffset.UTC).toInstant(), ZoneOffset.UTC);

	private static final WatchlistEntry TV_ENTRY = new WatchlistEntry(
		1L, 10L, 100L, WatchStatus.WATCHING, EPOCH, EPOCH, EPOCH, null
	);

	private static final WatchlistEntry MOVIE_ENTRY = new WatchlistEntry(
		2L, 10L, 200L, WatchStatus.WATCHING, EPOCH, EPOCH, EPOCH, null
	);

	private static final Title TV_TITLE = new Title(
		100L, "1399", "TMDB", TitleType.TV, "Game of Thrones", null, null, null, EPOCH, EPOCH
	);

	private static final Title MOVIE_TITLE = new Title(
		200L, "603", "TMDB", TitleType.MOVIE, "The Matrix", null, null, null, EPOCH, EPOCH
	);

	@BeforeEach
	void setUp() {
		episodeProgressRepository = Mockito.mock(EpisodeProgressRepository.class);
		watchlistEntryService = Mockito.mock(WatchlistEntryService.class);
		titleService = Mockito.mock(TitleService.class);
		episodeCacheRepository = Mockito.mock(TmdbEpisodeCacheRepository.class);
		service = new EpisodeProgressService(
			episodeProgressRepository, watchlistEntryService, titleService, episodeCacheRepository, FIXED_CLOCK
		);

		when(watchlistEntryService.findById(10L, 1L)).thenReturn(TV_ENTRY);
		when(watchlistEntryService.findById(10L, 2L)).thenReturn(MOVIE_ENTRY);
		when(titleService.findById(100L)).thenReturn(TV_TITLE);
		when(titleService.findById(200L)).thenReturn(MOVIE_TITLE);
	}

	private TmdbEpisodeCache episodeCache(int seasonNumber, int episodeNumber, LocalDate airDate) {
		TmdbEpisodeCache row = new TmdbEpisodeCache();
		row.setTmdbId(TV_TITLE.getExternalId());
		row.setSeasonNumber(seasonNumber);
		row.setEpisodeNumber(episodeNumber);
		row.setAirDate(airDate);
		return row;
	}

	// ─── getProgress ─────────────────────────────────────────────────────────

	@Test
	void getProgressReturnsAllForEntry() {
		EpisodeProgress ep1 = new EpisodeProgress(1L, 1L, 1, 1, true, EPOCH);
		EpisodeProgress ep2 = new EpisodeProgress(2L, 1L, 1, 2, false, null);
		when(episodeProgressRepository.findByWatchlistEntryId(1L)).thenReturn(List.of(ep1, ep2));

		List<EpisodeProgress> result = service.getProgress(10L, 1L, null);

		assertThat(result).hasSize(2);
		verify(episodeProgressRepository).findByWatchlistEntryId(1L);
	}

	@Test
	void getProgressFiltersBySeason() {
		EpisodeProgress ep1 = new EpisodeProgress(1L, 1L, 2, 1, true, EPOCH);
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumber(1L, 2)).thenReturn(List.of(ep1));

		List<EpisodeProgress> result = service.getProgress(10L, 1L, 2);

		assertThat(result).hasSize(1);
		assertThat(result.get(0).getSeasonNumber()).isEqualTo(2);
	}

	@Test
	void getProgressThrowsForMovieEntry() {
		assertThatThrownBy(() -> service.getProgress(10L, 2L, null))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("Episode tracking is only available for TV shows");
	}

	// ─── toggleEpisode ───────────────────────────────────────────────────────

	@Test
	void toggleEpisodeCreatesNewRowWhenNotFound() {
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumberAndEpisodeNumber(1L, 1, 3))
			.thenReturn(Optional.empty());
		when(episodeProgressRepository.save(any(EpisodeProgress.class)))
			.thenAnswer(inv -> {
				EpisodeProgress ep = inv.getArgument(0);
				ep.setId(99L);
				return ep;
			});

		EpisodeProgress result = service.toggleEpisode(10L, 1L, 1, 3);

		assertThat(result.getWatched()).isTrue();
		assertThat(result.getWatchedAt()).isNotNull();
		assertThat(result.getSeasonNumber()).isEqualTo(1);
		assertThat(result.getEpisodeNumber()).isEqualTo(3);

		ArgumentCaptor<EpisodeProgress> captor = ArgumentCaptor.forClass(EpisodeProgress.class);
		verify(episodeProgressRepository).save(captor.capture());
		assertThat(captor.getValue().getWatchlistEntryId()).isEqualTo(1L);
	}

	@Test
	void toggleEpisodeFlipsWatchedToUnwatched() {
		EpisodeProgress existing = new EpisodeProgress(5L, 1L, 1, 1, true, EPOCH);
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumberAndEpisodeNumber(1L, 1, 1))
			.thenReturn(Optional.of(existing));
		when(episodeProgressRepository.save(any(EpisodeProgress.class))).thenAnswer(inv -> inv.getArgument(0));

		EpisodeProgress result = service.toggleEpisode(10L, 1L, 1, 1);

		assertThat(result.getWatched()).isFalse();
		assertThat(result.getWatchedAt()).isNull();
	}

	@Test
	void toggleEpisodeFlipsUnwatchedToWatched() {
		EpisodeProgress existing = new EpisodeProgress(5L, 1L, 1, 2, false, null);
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumberAndEpisodeNumber(1L, 1, 2))
			.thenReturn(Optional.of(existing));
		when(episodeProgressRepository.save(any(EpisodeProgress.class))).thenAnswer(inv -> inv.getArgument(0));

		EpisodeProgress result = service.toggleEpisode(10L, 1L, 1, 2);

		assertThat(result.getWatched()).isTrue();
		assertThat(result.getWatchedAt()).isNotNull();
	}

	@Test
	void toggleEpisodeThrowsForMovieEntry() {
		assertThatThrownBy(() -> service.toggleEpisode(10L, 2L, 1, 1))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("Episode tracking is only available for TV shows");
	}

	@Test
	void toggleEpisodeRejectsUnairedEpisode() {
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumberAndEpisodeNumber(1L, 1, 5))
			.thenReturn(Optional.empty());
		when(episodeCacheRepository.findByTmdbIdAndSeasonNumber(TmdbCacheKey.tv(TV_TITLE.getExternalId()), 1))
			.thenReturn(List.of(episodeCache(1, 5, TODAY.plusDays(7))));

		assertThatThrownBy(() -> service.toggleEpisode(10L, 1L, 1, 5))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("Episode has not aired yet");

		verify(episodeProgressRepository, never()).save(any());
	}

	@Test
	void toggleEpisodeAllowsUnmarkingUnairedEpisode() {
		// A stray watched row on an episode that later slipped to a future date can still be cleared.
		EpisodeProgress existing = new EpisodeProgress(5L, 1L, 1, 5, true, EPOCH);
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumberAndEpisodeNumber(1L, 1, 5))
			.thenReturn(Optional.of(existing));
		when(episodeProgressRepository.save(any(EpisodeProgress.class))).thenAnswer(inv -> inv.getArgument(0));
		when(episodeCacheRepository.findByTmdbIdAndSeasonNumber(TmdbCacheKey.tv(TV_TITLE.getExternalId()), 1))
			.thenReturn(List.of(episodeCache(1, 5, TODAY.plusDays(7))));

		EpisodeProgress result = service.toggleEpisode(10L, 1L, 1, 5);

		assertThat(result.getWatched()).isFalse();
		assertThat(result.getWatchedAt()).isNull();
	}

	@Test
	void toggleEpisodeAllowsEpisodeWithNullAirDate() {
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumberAndEpisodeNumber(1L, 1, 5))
			.thenReturn(Optional.empty());
		when(episodeProgressRepository.save(any(EpisodeProgress.class))).thenAnswer(inv -> {
			EpisodeProgress ep = inv.getArgument(0);
			ep.setId(99L);
			return ep;
		});
		when(episodeCacheRepository.findByTmdbIdAndSeasonNumber(TmdbCacheKey.tv(TV_TITLE.getExternalId()), 1))
			.thenReturn(List.of(episodeCache(1, 5, null)));

		EpisodeProgress result = service.toggleEpisode(10L, 1L, 1, 5);

		assertThat(result.getWatched()).isTrue();
	}

	// ─── bulkMarkSeason ──────────────────────────────────────────────────────

	@Test
	@SuppressWarnings("unchecked")
	void bulkMarkSeasonCreatesRowsAndMarksWatched() {
		// Episodes 1 and 2 already exist, episode 3 does not
		EpisodeProgress ep1 = new EpisodeProgress(1L, 1L, 1, 1, true, EPOCH);
		EpisodeProgress ep2 = new EpisodeProgress(2L, 1L, 1, 2, true, EPOCH);
		EpisodeProgress ep3 = new EpisodeProgress(99L, 1L, 1, 3, true, EPOCH);
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumber(1L, 1))
			.thenReturn(
				List.of(
					new EpisodeProgress(1L, 1L, 1, 1, false, null),
					new EpisodeProgress(2L, 1L, 1, 2, false, null)
				),
				List.of(ep1, ep2, ep3)
			);
		when(episodeProgressRepository.saveAll(anyList())).thenAnswer(inv -> inv.getArgument(0));
		when(episodeProgressRepository.updateEpisodesWatched(eq(1L), eq(1), eq(List.of(1, 2, 3)), eq(true), any(Instant.class)))
			.thenReturn(3);

		List<EpisodeProgress> result = service.bulkMarkSeason(10L, 1L, 1, true, List.of(1, 2, 3));

		assertThat(result).hasSize(3);
		assertThat(result).allMatch(EpisodeProgress::getWatched);
		// Should have created only the missing episode 3, in a single batched write
		ArgumentCaptor<List<EpisodeProgress>> captor = ArgumentCaptor.forClass(List.class);
		verify(episodeProgressRepository).saveAll(captor.capture());
		assertThat(captor.getValue()).hasSize(1);
		assertThat(captor.getValue().get(0).getEpisodeNumber()).isEqualTo(3);
		verify(episodeProgressRepository).updateEpisodesWatched(eq(1L), eq(1), eq(List.of(1, 2, 3)), eq(true), any(Instant.class));
	}

	@Test
	void bulkMarkSeasonUnwatchedClearsTimestamp() {
		// All episodes already exist
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumber(1L, 2))
			.thenReturn(
				List.of(
					new EpisodeProgress(4L, 1L, 2, 1, true, EPOCH),
					new EpisodeProgress(5L, 1L, 2, 2, true, EPOCH)
				),
				List.of(
					new EpisodeProgress(4L, 1L, 2, 1, false, null),
					new EpisodeProgress(5L, 1L, 2, 2, false, null)
				)
			);
		when(episodeProgressRepository.updateSeasonWatched(1L, 2, false, null))
			.thenReturn(2);

		List<EpisodeProgress> result = service.bulkMarkSeason(10L, 1L, 2, false, List.of(1, 2));

		assertThat(result).hasSize(2);
		assertThat(result).noneMatch(EpisodeProgress::getWatched);
		// Nothing to create — no insert issued at all
		verify(episodeProgressRepository, never()).saveAll(anyList());
		verify(episodeProgressRepository).updateSeasonWatched(1L, 2, false, null);
	}

	@Test
	void bulkMarkSeasonThrowsForMovieEntry() {
		assertThatThrownBy(() -> service.bulkMarkSeason(10L, 2L, 1, true, List.of(1, 2)))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("Episode tracking is only available for TV shows");
	}

	@Test
	void bulkMarkSeasonWatchedExcludesUnairedEpisodes() {
		// Episodes 1–2 aired; episode 3 airs in the future and must be skipped.
		when(episodeCacheRepository.findByTmdbIdAndSeasonNumber(TmdbCacheKey.tv(TV_TITLE.getExternalId()), 1))
			.thenReturn(List.of(
				episodeCache(1, 1, TODAY.minusDays(14)),
				episodeCache(1, 2, TODAY.minusDays(7)),
				episodeCache(1, 3, TODAY.plusDays(7))
			));
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumber(1L, 1))
			.thenReturn(
				List.of(),
				List.of(
					new EpisodeProgress(1L, 1L, 1, 1, true, EPOCH),
					new EpisodeProgress(2L, 1L, 1, 2, true, EPOCH)
				)
			);
		when(episodeProgressRepository.saveAll(anyList())).thenAnswer(inv -> inv.getArgument(0));

		service.bulkMarkSeason(10L, 1L, 1, true, List.of(1, 2, 3));

		// Only aired episodes get progress rows created and marked watched.
		ArgumentCaptor<List<EpisodeProgress>> captor = ArgumentCaptor.forClass(List.class);
		verify(episodeProgressRepository).saveAll(captor.capture());
		assertThat(captor.getValue())
			.extracting(EpisodeProgress::getEpisodeNumber)
			.containsExactlyInAnyOrder(1, 2);
		verify(episodeProgressRepository)
			.updateEpisodesWatched(eq(1L), eq(1), eq(List.of(1, 2)), eq(true), any(Instant.class));
		verify(episodeProgressRepository, never())
			.updateSeasonWatched(any(), any(), eq(true), any());
	}

	@Test
	void bulkMarkSeasonUnwatchedIncludesUnairedEpisodes() {
		// Clearing watched flags is always allowed, even for unaired episodes.
		when(episodeProgressRepository.findByWatchlistEntryIdAndSeasonNumber(1L, 1))
			.thenReturn(
				List.of(
					new EpisodeProgress(1L, 1L, 1, 1, true, EPOCH),
					new EpisodeProgress(2L, 1L, 1, 2, true, EPOCH)
				),
				List.of(
					new EpisodeProgress(1L, 1L, 1, 1, false, null),
					new EpisodeProgress(2L, 1L, 1, 2, false, null)
				)
			);
		when(episodeProgressRepository.updateSeasonWatched(1L, 1, false, null)).thenReturn(2);

		service.bulkMarkSeason(10L, 1L, 1, false, List.of(1, 2, 3));

		// No air-date lookup needed when unmarking.
		verify(episodeCacheRepository, never()).findByTmdbIdAndSeasonNumber(any(), any());
		verify(episodeProgressRepository).updateSeasonWatched(1L, 1, false, null);
	}

	// ─── markEpisodes (#458) ─────────────────────────────────────────────────

	private void stubSavedProgress(EpisodeProgress... rows) {
		when(episodeProgressRepository.findByWatchlistEntryId(1L)).thenReturn(List.of(rows));
		when(episodeProgressRepository.saveAll(anyList())).thenAnswer(inv -> inv.getArgument(0));
	}

	private static String code(EpisodeProgress ep) {
		return "S" + ep.getSeasonNumber() + "E" + ep.getEpisodeNumber();
	}

	@Test
	void markEpisodesMarksAcrossSeasonsInOneWrite() {
		stubSavedProgress(new EpisodeProgress(1L, 1L, 1, 1, false, null));

		List<EpisodeProgress> changed = service.markEpisodes(10L, 1L, true, List.of(
			new SeasonEpisodes(1, List.of(1, 2)), new SeasonEpisodes(2, List.of(1))
		));

		assertThat(changed).extracting(EpisodeProgressServiceTest::code).containsExactly("S1E1", "S1E2", "S2E1");
		assertThat(changed).allMatch(EpisodeProgress::getWatched);
		assertThat(changed).allMatch(ep -> ep.getWatchedAt().equals(FIXED_CLOCK.instant()));
		assertThat(changed).allMatch(ep -> ep.getWatchlistEntryId().equals(1L));
		// The existing row is reused; a second one would break the unique constraint
		assertThat(changed.get(0).getId()).isEqualTo(1L);
		verify(episodeProgressRepository).saveAll(changed);
	}

	@Test
	void markEpisodesLeavesWatchedEpisodesAndTheirDatesAlone() {
		EpisodeProgress seen = new EpisodeProgress(1L, 1L, 1, 1, true, EPOCH);
		stubSavedProgress(seen);

		List<EpisodeProgress> changed =
			service.markEpisodes(10L, 1L, true, List.of(new SeasonEpisodes(1, List.of(1, 2))));

		assertThat(changed).extracting(EpisodeProgressServiceTest::code).containsExactly("S1E2");
		assertThat(seen.getWatchedAt()).isEqualTo(EPOCH);
	}

	@Test
	void markEpisodesSkipsUnairedEpisodes() {
		stubSavedProgress();
		when(episodeCacheRepository.findByTmdbIdAndSeasonNumber(TmdbCacheKey.tv(TV_TITLE.getExternalId()), 2))
			.thenReturn(List.of(
				episodeCache(2, 1, TODAY), episodeCache(2, 2, TODAY.plusDays(1)), episodeCache(2, 3, null)
			));

		List<EpisodeProgress> changed = service.markEpisodes(10L, 1L, true, List.of(
			new SeasonEpisodes(1, List.of(1)), new SeasonEpisodes(2, List.of(1, 2, 3))
		));

		assertThat(changed).extracting(EpisodeProgressServiceTest::code).containsExactly("S1E1", "S2E1", "S2E3");
	}

	@Test
	void markEpisodesCreatesOneRowForAnEpisodeListedTwice() {
		stubSavedProgress();

		List<EpisodeProgress> changed = service.markEpisodes(10L, 1L, true, List.of(
			new SeasonEpisodes(1, List.of(1, 1)), new SeasonEpisodes(1, List.of(1))
		));

		assertThat(changed).hasSize(1);
	}

	@Test
	void markEpisodesUnwatchedClearsOnlyTheListedEpisodes() {
		EpisodeProgress notListed = new EpisodeProgress(1L, 1L, 1, 1, true, EPOCH);
		// Unaired episodes can always be cleared
		when(episodeCacheRepository.findByTmdbIdAndSeasonNumber(any(), any()))
			.thenReturn(List.of(episodeCache(1, 2, TODAY.plusDays(1))));
		stubSavedProgress(
			notListed,
			new EpisodeProgress(2L, 1L, 1, 2, true, EPOCH),
			new EpisodeProgress(3L, 1L, 2, 1, true, EPOCH)
		);

		// S2E9 was never tracked, so there is nothing to clear
		List<EpisodeProgress> changed = service.markEpisodes(10L, 1L, false, List.of(
			new SeasonEpisodes(1, List.of(2)), new SeasonEpisodes(2, List.of(1, 9))
		));

		assertThat(changed).extracting(EpisodeProgressServiceTest::code).containsExactly("S1E2", "S2E1");
		assertThat(changed).allMatch(ep -> !ep.getWatched() && ep.getWatchedAt() == null);
		assertThat(notListed.getWatched()).isTrue();
	}

	@Test
	void markEpisodesThrowsForMovieEntry() {
		assertThatThrownBy(() -> service.markEpisodes(10L, 2L, true, List.of(new SeasonEpisodes(1, List.of(1)))))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("Episode tracking is only available for TV shows");
	}

	// The mocks can't show a rollback, so this only pins what makes it one transaction.
	@Test
	void markEpisodesRunsInOneTransaction() throws Exception {
		assertThat(EpisodeProgressService.class
			.getMethod("markEpisodes", Long.class, Long.class, boolean.class, List.class)
			.isAnnotationPresent(Transactional.class)).isTrue();
	}
}
