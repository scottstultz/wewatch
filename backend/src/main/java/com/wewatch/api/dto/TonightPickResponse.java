package com.wewatch.api.dto;

import java.time.LocalDate;

import com.wewatch.api.model.TitleType;

import io.swagger.v3.oas.annotations.media.Schema;

/**
 * One watchlist entry to pick from tonight (#359): one that fits the requested time window, or any
 * unfinished one when no window was given (#456).
 *
 * <p>Deliberately slim: the caller already holds the entries, so this carries the entry id to join
 * on plus the runtime the decision was made from.
 */
@Schema(description = "A watchlist entry that could be watched tonight, and how long it takes.")
public record TonightPickResponse(
	Long entryId,
	@Schema(description = "Whether the title is a movie or a TV show", allowableValues = {"MOVIE", "TV"})
	TitleType type,
	@Schema(description = "For a movie its own runtime; for a show the runtime of the next unwatched "
		+ "episode. Null when unknown, which only happens without `maxMinutes`: a title with no known "
		+ "runtime cannot be judged to fit a window.", nullable = true)
	Integer runtimeMinutes,
	@Schema(description = "Season of the next unwatched episode; null for movies")
	Integer nextSeason,
	@Schema(description = "Number of the next unwatched episode; null for movies")
	Integer nextEpisode,
	@Schema(description = "Name of the next unwatched episode; null for movies or when unknown")
	String nextEpisodeName,
	@Schema(description = "Air date of the next unwatched episode, which may be in the future; "
		+ "null for movies or when unknown")
	LocalDate nextAirDate
) {
}
