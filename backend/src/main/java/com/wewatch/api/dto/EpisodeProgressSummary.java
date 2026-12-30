package com.wewatch.api.dto;

import java.time.Instant;

import io.swagger.v3.oas.annotations.media.Schema;

public record EpisodeProgressSummary(
	long watchedCount,
	@Schema(description = "Season number of the last watched episode; null if nothing watched yet")
	Integer lastWatchedSeason,
	@Schema(description = "Episode number (within lastWatchedSeason) of the last watched episode; "
		+ "null if nothing watched yet")
	Integer lastWatchedEpisode,
	@Schema(description = "Season number of the next unwatched episode; null if there is none")
	Integer nextSeason,
	@Schema(description = "Episode number (within nextSeason) of the next unwatched episode; null "
		+ "if there is none")
	Integer nextEpisode,
	String nextEpisodeName,
	@Schema(description = "Air date of the next unwatched episode; null if unaired or unknown")
	java.time.LocalDate nextAirDate,
	Integer nextRuntimeMinutes,
	@Schema(description = "TMDB show status (e.g. \"Returning Series\", \"Ended\", \"Canceled\")")
	String showStatus,
	@Schema(description = "When an episode was last watched; null if unknown. Watching an episode "
		+ "doesn't change the entry's own updatedAt, so read both to order by recent activity (#461)")
	Instant lastWatchedAt
) {
}
