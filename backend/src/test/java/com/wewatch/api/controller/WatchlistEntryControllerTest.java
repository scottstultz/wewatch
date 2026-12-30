package com.wewatch.api.controller;

import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import com.wewatch.api.dto.EpisodeProgressSummary;
import com.wewatch.api.exception.DuplicateWatchlistEntryException;
import com.wewatch.api.exception.ForbiddenException;
import com.wewatch.api.model.Title;
import com.wewatch.api.model.TitleType;
import com.wewatch.api.model.User;
import com.wewatch.api.model.WatchStatus;
import com.wewatch.api.model.WatchlistEntry;
import com.wewatch.api.security.JwtTokenService;
import com.wewatch.api.security.SecurityConfig;
import com.wewatch.api.service.EpisodeProgressSummaryService;
import com.wewatch.api.service.SuggestionService;
import com.wewatch.api.service.TitleRatingService;
import com.wewatch.api.service.TitleService;
import com.wewatch.api.service.TmdbCacheService;
import com.wewatch.api.service.UserService;
import com.wewatch.api.service.WatchlistEntryService;
import com.wewatch.api.service.WatchlistService;

@WebMvcTest(WatchlistEntryController.class)
@Import(SecurityConfig.class)
@ActiveProfiles("local")
class WatchlistEntryControllerTest {

	@Autowired
	private MockMvc mockMvc;

	@MockBean
	private WatchlistEntryService watchlistEntryService;

	@MockBean
	private TitleService titleService;

	@MockBean
	private UserService userService;

	@MockBean
	private WatchlistService watchlistService;

	@MockBean
	private EpisodeProgressSummaryService episodeProgressSummaryService;

	@MockBean
	private TmdbCacheService tmdbCacheService;

	@MockBean
	private SuggestionService suggestionService;

	@MockBean
	private TitleRatingService titleRatingService;

	@MockBean
	private JwtDecoder jwtDecoder;

	@MockBean
	private JwtTokenService jwtTokenService;

	private static final User TEST_USER = new User(10L, "test@example.com", "Test User", Instant.EPOCH, Instant.EPOCH, "google", "sub-123");

	private static final Title TEST_TITLE = new Title(20L, "603", "TMDB", TitleType.MOVIE, "The Matrix", null, null, "/poster.jpg", Instant.EPOCH, Instant.EPOCH);

	@BeforeEach
	void setUpMocks() {
		when(titleService.findById(20L)).thenReturn(TEST_TITLE);
		when(titleService.findByIds(any())).thenReturn(Map.of(20L, TEST_TITLE));
		// Default: caller is a member/editor — individual tests override this to test 403/404
		when(watchlistService.requireMember(any(), any())).thenReturn(null);
		when(watchlistService.requireEditor(any(), any())).thenReturn(null);
		// A Mockito mock answers null for a Map return, and the controller reads this on every
		// response path (#381, #392) — without a default every test in this file would NPE.
		when(tmdbCacheService.cacheIdsByTitleId(any(), any(), any())).thenReturn(Map.of());
	}

	private static RequestPostProcessor asUser(User user) {
		return authentication(new UsernamePasswordAuthenticationToken(user, null, List.of()));
	}

	@Test
	void createWatchlistEntryReturnsCreatedEntry() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry createdEntry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);
		createdEntry.setExternalId("603");
		createdEntry.setExternalSource("TMDB");

		when(watchlistEntryService.create(any(WatchlistEntry.class))).thenReturn(createdEntry);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20,
					  "status": "WANT_TO_WATCH"
					}
					""")
		)
			.andExpect(status().isCreated())
			.andExpect(header().string("Location", "/api/watchlists/10/entries/1"))
			.andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
			.andExpect(jsonPath("$.id").value(1))
			.andExpect(jsonPath("$.watchlistId").value(10))
			.andExpect(jsonPath("$.titleId").value(20))
			.andExpect(jsonPath("$.status").value("WANT_TO_WATCH"))
			.andExpect(jsonPath("$.externalId").value("603"))
			.andExpect(jsonPath("$.externalSource").value("TMDB"))
			.andExpect(jsonPath("$.name").value("The Matrix"))
			.andExpect(jsonPath("$.type").value("MOVIE"))
			.andExpect(jsonPath("$.posterUrl").value("/poster.jpg"))
			.andExpect(jsonPath("$.addedAt").value("2026-04-28T12:00:00Z"))
			.andExpect(jsonPath("$.updatedAt").value("2026-04-28T12:00:00Z"))
			.andExpect(jsonPath("$.providerIds").isArray())
			.andExpect(jsonPath("$.providerIds.length()").value(0));

		verify(watchlistEntryService).create(any(WatchlistEntry.class));
	}

	@Test
	void createWatchlistEntryAllowsMissingStatus() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry createdEntry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);

		when(watchlistEntryService.create(any(WatchlistEntry.class))).thenReturn(createdEntry);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isCreated())
			.andExpect(jsonPath("$.status").value("WANT_TO_WATCH"));
	}

	@Test
	void createWatchlistEntryReturnsBadRequestWhenTitleIdMissing() throws Exception {
		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "status": "WANT_TO_WATCH"
					}
					""")
		)
			.andExpect(status().isBadRequest())
			.andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
			.andExpect(jsonPath("$.status").value(400))
			.andExpect(jsonPath("$.error").value("Bad Request"));
	}

	@Test
	void createWatchlistEntryReturnsNotFoundWhenWatchlistMissing() throws Exception {
		doThrow(new NoSuchElementException("Watchlist not found: 10"))
			.when(watchlistService).requireEditor(10L, 10L);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isNotFound())
			.andExpect(jsonPath("$.message").value("Watchlist not found: 10"));
	}

	@Test
	void createWatchlistEntryReturnsForbiddenWhenNotMember() throws Exception {
		doThrow(new ForbiddenException("Not a member of this watchlist"))
			.when(watchlistService).requireEditor(10L, 10L);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isForbidden())
			.andExpect(jsonPath("$.message").value("Not a member of this watchlist"));
	}

	@Test
	void createWatchlistEntryReturnsForbiddenWhenViewer() throws Exception {
		doThrow(new ForbiddenException("Editor role required"))
			.when(watchlistService).requireEditor(10L, 10L);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isForbidden())
			.andExpect(jsonPath("$.message").value("Editor role required"));
	}

	@Test
	void createWatchlistEntryReturnsNotFoundWhenTitleMissing() throws Exception {
		when(watchlistEntryService.create(any(WatchlistEntry.class)))
			.thenThrow(new NoSuchElementException("Title not found: 20"));

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isNotFound())
			.andExpect(jsonPath("$.message").value("Title not found: 20"));
	}

	@Test
	void createWatchlistEntryReturnsConflictWhenDuplicate() throws Exception {
		when(watchlistEntryService.create(any(WatchlistEntry.class)))
			.thenThrow(new DuplicateWatchlistEntryException(10L, 20L));

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isConflict())
			.andExpect(jsonPath("$.message").value("Watchlist entry already exists for watchlist 10 and title 20"));
	}

	@Test
	void createWatchlistEntryReturnsUnauthorizedWhenNoToken() throws Exception {
		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "titleId": 20
					}
					""")
		)
			.andExpect(status().isUnauthorized());
	}

	@Test
	void getWatchlistEntriesReturnsEntriesForWatchlist() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry entry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(entry)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
			.andExpect(jsonPath("$.content[0].id").value(1))
			.andExpect(jsonPath("$.content[0].watchlistId").value(10))
			.andExpect(jsonPath("$.content[0].titleId").value(20))
			.andExpect(jsonPath("$.content[0].status").value("WANT_TO_WATCH"))
			.andExpect(jsonPath("$.content[0].addedAt").value("2026-04-28T12:00:00Z"));

		verify(watchlistEntryService).findByFilters(eq(10L), isNull(), any(Pageable.class));
	}

	@Test
	void getWatchlistEntriesCarryGenreAndProviderIdsFromOneBatchCacheRead() throws Exception {
		// #381/#392: the Library filters/badges on these, so they ride the entry rather than
		// costing a second round trip — and the whole page is one cache read, not one per entry.
		// Two entries, so times(1) actually distinguishes the batch from a per-entry lookup.
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry matrix = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);
		WatchlistEntry thrones = new WatchlistEntry(
			2L, 10L, 21L, WatchStatus.WATCHING, addedAt, addedAt, null, null
		);
		Title tvTitle = new Title(21L, "1399", "TMDB", TitleType.TV, "Game of Thrones", null, null, null,
			Instant.EPOCH, Instant.EPOCH);

		when(titleService.findByIds(any())).thenReturn(Map.of(20L, TEST_TITLE, 21L, tvTitle));
		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(matrix, thrones)));
		when(tmdbCacheService.cacheIdsByTitleId(any(), any(), any()))
			.thenReturn(Map.of(
				20L, new TmdbCacheService.TitleCacheIds(List.of(28, 878), List.of(8), null),
				21L, new TmdbCacheService.TitleCacheIds(List.of(10765), List.of(1899), null)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].genreIds.length()").value(2))
			.andExpect(jsonPath("$.content[0].genreIds[0]").value(28))
			.andExpect(jsonPath("$.content[0].genreIds[1]").value(878))
			.andExpect(jsonPath("$.content[0].providerIds.length()").value(1))
			.andExpect(jsonPath("$.content[0].providerIds[0]").value(8))
			.andExpect(jsonPath("$.content[1].genreIds.length()").value(1))
			.andExpect(jsonPath("$.content[1].genreIds[0]").value(10765))
			.andExpect(jsonPath("$.content[1].providerIds[0]").value(1899));

		verify(tmdbCacheService, times(1)).cacheIdsByTitleId(any(), any(), any());
	}

	// #461: what "Shortest" in the Library sorts by. A movie's own length, or a show's next episode.
	@Test
	void getWatchlistEntriesCarryRuntimes() throws Exception {
		Instant at = Instant.parse("2026-04-28T12:00:00Z");
		Title started = show(21L);
		Title unstarted = show(22L);
		Title caughtUp = show(23L);
		Title zeroLength = new Title(24L, "24", "TMDB", TitleType.MOVIE, "Movie 24", null, null, null, Instant.EPOCH, Instant.EPOCH);

		when(titleService.findByIds(any())).thenReturn(
			Map.of(20L, TEST_TITLE, 21L, started, 22L, unstarted, 23L, caughtUp, 24L, zeroLength));
		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class))).thenReturn(new PageImpl<>(List.of(
			new WatchlistEntry(1L, 10L, 20L, WatchStatus.WATCHING, at, at, at, null),
			new WatchlistEntry(2L, 10L, 21L, WatchStatus.WATCHING, at, at, at, null),
			new WatchlistEntry(3L, 10L, 22L, WatchStatus.WANT_TO_WATCH, at, at, null, null),
			new WatchlistEntry(4L, 10L, 23L, WatchStatus.WATCHING, at, at, at, null),
			new WatchlistEntry(5L, 10L, 24L, WatchStatus.WATCHING, at, at, at, null))));
		when(tmdbCacheService.cacheIdsByTitleId(any(), any(), any())).thenReturn(Map.of(
			20L, new TmdbCacheService.TitleCacheIds(List.of(), List.of(), 136),
			24L, new TmdbCacheService.TitleCacheIds(List.of(), List.of(), 0)));
		when(episodeProgressSummaryService.buildSummaries(any())).thenReturn(Map.of(
			2L, new EpisodeProgressSummary(3, 1, 3, 1, 4, "Four", null, 47, null, at),
			4L, new EpisodeProgressSummary(9, 1, 9, null, null, null, null, null, "Ended", at)));
		when(episodeProgressSummaryService.nextRuntimes(any())).thenReturn(Map.of(3L, 58));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].runtimeMinutes").value(136))
			.andExpect(jsonPath("$.content[1].runtimeMinutes").value(47))
			.andExpect(jsonPath("$.content[1].episodeProgress.lastWatchedAt").value("2026-04-28T12:00:00Z"))
			.andExpect(jsonPath("$.content[2].runtimeMinutes").value(58))
			.andExpect(jsonPath("$.content[3].runtimeMinutes").value(nullValue()))
			.andExpect(jsonPath("$.content[4].runtimeMinutes").value(nullValue()));

		// Only the show without progress costs the extra query
		verify(episodeProgressSummaryService, times(1)).nextRuntimes(List.of(3L));
	}

	@Test
	void getWatchlistEntryCarriesTheRuntimeOfAnUnstartedShow() throws Exception {
		Instant at = Instant.parse("2026-04-28T12:00:00Z");
		when(watchlistEntryService.findById(10L, 3L)).thenReturn(
			new WatchlistEntry(3L, 10L, 22L, WatchStatus.WANT_TO_WATCH, at, at, null, null));
		when(titleService.findById(22L)).thenReturn(show(22L));
		when(episodeProgressSummaryService.nextRuntimes(List.of(3L))).thenReturn(Map.of(3L, 58));

		mockMvc.perform(get("/api/watchlists/10/entries/3").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.runtimeMinutes").value(58));
	}

	private static Title show(Long id) {
		return new Title(id, id.toString(), "TMDB", TitleType.TV, "Show " + id, null, null, null, Instant.EPOCH, Instant.EPOCH);
	}

	@Test
	void getWatchlistEntriesReturnEmptyGenreAndProviderIdsForAnUncachedTitle() throws Exception {
		// An entry whose title has no tmdb_title_cache row must serialize [] for both fields —
		// never null and never an error — so a client filtering or badging can treat it as
		// "nothing known" rather than handling a missing field.
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry entry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(entry)));
		when(tmdbCacheService.cacheIdsByTitleId(any(), any(), any())).thenReturn(Map.of());

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].genreIds").isArray())
			.andExpect(jsonPath("$.content[0].genreIds.length()").value(0))
			.andExpect(jsonPath("$.content[0].providerIds").isArray())
			.andExpect(jsonPath("$.content[0].providerIds.length()").value(0));
	}

	@Test
	void getWatchlistEntriesResolvesTheCallersRegionAndServicesForBadging() throws Exception {
		// #392: badges mean "on a service *you* have" — the controller must pass the caller's
		// own configured region/services into the batch read, defaulting the region the same way
		// TitleController does for /titles/detail.
		User configuredCaller = new User(11L, "configured@example.com", "Configured User",
			Instant.EPOCH, Instant.EPOCH, "google", "sub-456");
		configuredCaller.setWatchRegion("GB");
		configuredCaller.setWatchProviderIds(List.of(8, 9));

		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry entry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);
		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(entry)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(configuredCaller)))
			.andExpect(status().isOk());

		verify(tmdbCacheService).cacheIdsByTitleId(any(), eq("GB"), eq(List.of(8, 9)));
	}

	@Test
	void getWatchlistEntriesDefaultsTheRegionWhenTheCallerHasNoneConfigured() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry entry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);
		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(entry)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk());

		verify(tmdbCacheService).cacheIdsByTitleId(any(), eq("US"), isNull());
	}

	@Test
	void getWatchlistEntriesReturnsEmptyListWhenNoEntriesExist() throws Exception {
		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of()));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content").isArray())
			.andExpect(jsonPath("$.content").isEmpty());
	}

	@Test
	void getWatchlistEntriesFiltersByStatus() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry entry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WATCHING, addedAt, addedAt, addedAt, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), eq(WatchStatus.WATCHING), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(entry)));

		mockMvc.perform(get("/api/watchlists/10/entries")
			.with(asUser(TEST_USER))
			.param("status", "WATCHING"))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].status").value("WATCHING"))
			.andExpect(jsonPath("$.content[0].startedAt").value("2026-04-28T12:00:00Z"));

		verify(watchlistEntryService).findByFilters(eq(10L), eq(WatchStatus.WATCHING), any(Pageable.class));
	}

	@Test
	void getWatchlistEntriesReturnsNotFoundWhenWatchlistMissing() throws Exception {
		doThrow(new NoSuchElementException("Watchlist not found: 10"))
			.when(watchlistService).requireMember(10L, 10L);

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isNotFound())
			.andExpect(jsonPath("$.message").value("Watchlist not found: 10"));
	}

	@Test
	void getWatchlistEntriesReturnsForbiddenWhenNotMember() throws Exception {
		doThrow(new ForbiddenException("Not a member of this watchlist"))
			.when(watchlistService).requireMember(10L, 10L);

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isForbidden())
			.andExpect(jsonPath("$.message").value("Not a member of this watchlist"));
	}

	@Test
	void getWatchlistEntriesReturnsUnauthorizedWhenNoToken() throws Exception {
		mockMvc.perform(get("/api/watchlists/10/entries"))
			.andExpect(status().isUnauthorized());
	}

	@Test
	void getWatchlistEntryReturnsEntry() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry entry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);

		when(watchlistEntryService.findById(10L, 1L)).thenReturn(entry);

		mockMvc.perform(get("/api/watchlists/10/entries/1").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.id").value(1))
			.andExpect(jsonPath("$.watchlistId").value(10))
			.andExpect(jsonPath("$.status").value("WANT_TO_WATCH"));

		verify(watchlistEntryService).findById(10L, 1L);
	}

	@Test
	void getWatchlistEntryReturnsNotFoundWhenEntryMissing() throws Exception {
		when(watchlistEntryService.findById(10L, 1L))
			.thenThrow(new NoSuchElementException("Watchlist entry not found: 1"));

		mockMvc.perform(get("/api/watchlists/10/entries/1").with(asUser(TEST_USER)))
			.andExpect(status().isNotFound())
			.andExpect(jsonPath("$.message").value("Watchlist entry not found: 1"));
	}

	@Test
	void updateWatchlistEntryReturnsUpdatedEntry() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		Instant updatedAt = Instant.parse("2026-04-28T13:00:00Z");
		WatchlistEntry updatedEntry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WATCHING, addedAt, updatedAt, updatedAt, null
		);

		when(watchlistEntryService.update(eq(10L), eq(1L), any(WatchlistEntry.class))).thenReturn(updatedEntry);

		mockMvc.perform(
			patch("/api/watchlists/10/entries/1")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "status": "WATCHING"
					}
					""")
		)
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.id").value(1))
			.andExpect(jsonPath("$.watchlistId").value(10))
			.andExpect(jsonPath("$.status").value("WATCHING"))
			.andExpect(jsonPath("$.startedAt").value("2026-04-28T13:00:00Z"));

		verify(watchlistEntryService).update(eq(10L), eq(1L), any(WatchlistEntry.class));
	}

	@Test
	void updateWatchlistEntryRecomputesSuggestionsAfterUpdate() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		Instant updatedAt = Instant.parse("2026-04-28T13:00:00Z");
		WatchlistEntry updatedEntry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WATCHED, addedAt, updatedAt, updatedAt, updatedAt
		);

		when(watchlistEntryService.update(eq(10L), eq(1L), any(WatchlistEntry.class))).thenReturn(updatedEntry);

		mockMvc.perform(
			patch("/api/watchlists/10/entries/1")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "status": "WATCHED"
					}
					""")
		)
			.andExpect(status().isOk());

		InOrder order = inOrder(watchlistEntryService, suggestionService);
		order.verify(watchlistEntryService).update(eq(10L), eq(1L), any(WatchlistEntry.class));
		order.verify(suggestionService).recompute(10L);
	}

	@Test
	void updateWatchlistEntryReturnsNotFoundWhenEntryMissing() throws Exception {
		when(watchlistEntryService.update(eq(10L), eq(1L), any(WatchlistEntry.class)))
			.thenThrow(new NoSuchElementException("Watchlist entry not found: 1"));

		mockMvc.perform(
			patch("/api/watchlists/10/entries/1")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "status": "WATCHING"
					}
					""")
		)
			.andExpect(status().isNotFound())
			.andExpect(jsonPath("$.message").value("Watchlist entry not found: 1"));
	}

	@Test
	void updateWatchlistEntryReturnsBadRequestWhenStatusInvalid() throws Exception {
		mockMvc.perform(
			patch("/api/watchlists/10/entries/1")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "status": "INVALID_STATUS"
					}
					""")
		)
			.andExpect(status().isBadRequest());
	}

	@Test
	void deleteWatchlistEntryReturnsNoContent() throws Exception {
		doNothing().when(watchlistEntryService).deleteById(10L, 1L);

		mockMvc.perform(delete("/api/watchlists/10/entries/1").with(asUser(TEST_USER)))
			.andExpect(status().isNoContent());

		verify(watchlistEntryService).deleteById(10L, 1L);
	}

	@Test
	void deleteWatchlistEntryReturnsNoContentWhenEntryDoesNotExist() throws Exception {
		doNothing().when(watchlistEntryService).deleteById(10L, 99L);

		mockMvc.perform(delete("/api/watchlists/10/entries/99").with(asUser(TEST_USER)))
			.andExpect(status().isNoContent());

		verify(watchlistEntryService).deleteById(10L, 99L);
	}

	// ─── Viewer role restrictions ────────────────────────────────────────────

	@Test
	void updateWatchlistEntryReturnsForbiddenWhenViewer() throws Exception {
		doThrow(new ForbiddenException("Editor role required"))
			.when(watchlistService).requireEditor(10L, 10L);

		mockMvc.perform(
			patch("/api/watchlists/10/entries/1")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "status": "WATCHED"
					}
					""")
		)
			.andExpect(status().isForbidden())
			.andExpect(jsonPath("$.message").value("Editor role required"));
	}

	@Test
	void deleteWatchlistEntryReturnsForbiddenWhenViewer() throws Exception {
		doThrow(new ForbiddenException("Editor role required"))
			.when(watchlistService).requireEditor(10L, 10L);

		mockMvc.perform(delete("/api/watchlists/10/entries/1").with(asUser(TEST_USER)))
			.andExpect(status().isForbidden())
			.andExpect(jsonPath("$.message").value("Editor role required"));
	}

	// ─── Episode progress summary on entries ────────────────────────────────

	private static final Title TV_TITLE = new Title(
		30L, "1399", "TMDB", TitleType.TV, "Game of Thrones",
		null, null, null, Instant.EPOCH, Instant.EPOCH
	);

	@Test
	void getEntriesIncludesEpisodeSummaryForTvWithProgress() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry tvEntry = new WatchlistEntry(
			5L, 10L, 30L, WatchStatus.WATCHING, addedAt, addedAt, addedAt, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(tvEntry)));
		when(titleService.findByIds(any())).thenReturn(Map.of(30L, TV_TITLE));
		when(episodeProgressSummaryService.buildSummaries(Map.of(5L, "1399")))
			.thenReturn(Map.of(5L, new EpisodeProgressSummary(
				8, 2, 5, null, null, null, null, null, null, null
			)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].id").value(5))
			.andExpect(jsonPath("$.content[0].episodeProgress.watchedCount").value(8))
			.andExpect(jsonPath("$.content[0].episodeProgress.lastWatchedSeason").value(2))
			.andExpect(jsonPath("$.content[0].episodeProgress.lastWatchedEpisode").value(5))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextSeason").doesNotExist())
			.andExpect(jsonPath("$.content[0].episodeProgress.nextEpisode").doesNotExist());
	}

	@Test
	void getEntriesIncludesNextEpisodeInSummaryWhenAvailable() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry tvEntry = new WatchlistEntry(
			5L, 10L, 30L, WatchStatus.WATCHING, addedAt, addedAt, addedAt, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(tvEntry)));
		when(titleService.findByIds(any())).thenReturn(Map.of(30L, TV_TITLE));
		when(episodeProgressSummaryService.buildSummaries(Map.of(5L, "1399")))
			.thenReturn(Map.of(5L, new EpisodeProgressSummary(
				10, 1, 10, 2, 1, "The North Remembers",
				LocalDate.parse("2012-04-01"), 57, null, null
			)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].episodeProgress.nextSeason").value(2))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextEpisode").value(1))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextEpisodeName").value("The North Remembers"))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextRuntimeMinutes").value(57));
	}

	@Test
	void getEntriesReturnsNextEpisodeWithNullAirDate() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry tvEntry = new WatchlistEntry(
			5L, 10L, 30L, WatchStatus.WATCHING, addedAt, addedAt, addedAt, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(tvEntry)));
		when(titleService.findByIds(any())).thenReturn(Map.of(30L, TV_TITLE));
		when(episodeProgressSummaryService.buildSummaries(Map.of(5L, "1399")))
			.thenReturn(Map.of(5L, new EpisodeProgressSummary(
				3, 1, 3, 1, 4, "Episode 4", null, 45, null, null
			)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].episodeProgress.nextSeason").value(1))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextEpisode").value(4))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextEpisodeName").value("Episode 4"))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextAirDate").doesNotExist())
			.andExpect(jsonPath("$.content[0].episodeProgress.nextRuntimeMinutes").value(45));
	}

	@Test
	void getEntriesShowsStatusForCaughtUpEndedSeries() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry tvEntry = new WatchlistEntry(
			5L, 10L, 30L, WatchStatus.WATCHED, addedAt, addedAt, addedAt, addedAt
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(tvEntry)));
		when(titleService.findByIds(any())).thenReturn(Map.of(30L, TV_TITLE));
		when(episodeProgressSummaryService.buildSummaries(Map.of(5L, "1399")))
			.thenReturn(Map.of(5L, new EpisodeProgressSummary(
				73, 8, 6, null, null, null, null, null, "Ended", null
			)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].episodeProgress.watchedCount").value(73))
			.andExpect(jsonPath("$.content[0].episodeProgress.showStatus").value("Ended"))
			.andExpect(jsonPath("$.content[0].episodeProgress.nextSeason").doesNotExist());
	}

	@Test
	void getEntriesOmitsSummaryForTvWithNoProgress() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry tvEntry = new WatchlistEntry(
			5L, 10L, 30L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(tvEntry)));
		when(titleService.findByIds(any())).thenReturn(Map.of(30L, TV_TITLE));
		when(episodeProgressSummaryService.buildSummaries(Map.of(5L, "1399")))
			.thenReturn(Map.of());

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].id").value(5))
			.andExpect(jsonPath("$.content[0].episodeProgress").doesNotExist());
	}

	// ─── Prewarm cache on add ────────────────────────────────────────────────

	@Test
	void createWatchlistEntryTriggersPrewarmForTvTitle() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry createdEntry = new WatchlistEntry(
			6L, 10L, 30L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);
		when(titleService.findById(30L)).thenReturn(TV_TITLE);
		when(watchlistEntryService.create(any(WatchlistEntry.class))).thenReturn(createdEntry);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{ "titleId": 30, "status": "WANT_TO_WATCH" }
					""")
		).andExpect(status().isCreated());

		verify(tmdbCacheService).prewarmShow("1399");
	}

	@Test
	void createWatchlistEntryDoesNotPrewarmForMovie() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry createdEntry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);
		when(watchlistEntryService.create(any(WatchlistEntry.class))).thenReturn(createdEntry);

		mockMvc.perform(
			post("/api/watchlists/10/entries")
				.with(asUser(TEST_USER))
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{ "titleId": 20, "status": "WANT_TO_WATCH" }
					""")
		).andExpect(status().isCreated());

		verify(tmdbCacheService, org.mockito.Mockito.never()).prewarmShow(any());
	}

	@Test
	void getEntriesOmitsSummaryForMovie() throws Exception {
		Instant addedAt = Instant.parse("2026-04-28T12:00:00Z");
		WatchlistEntry movieEntry = new WatchlistEntry(
			1L, 10L, 20L, WatchStatus.WANT_TO_WATCH, addedAt, addedAt, null, null
		);

		when(watchlistEntryService.findByFilters(eq(10L), isNull(), any(Pageable.class)))
			.thenReturn(new PageImpl<>(List.of(movieEntry)));

		mockMvc.perform(get("/api/watchlists/10/entries").with(asUser(TEST_USER)))
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.content[0].id").value(1))
			.andExpect(jsonPath("$.content[0].episodeProgress").doesNotExist());
	}
}
