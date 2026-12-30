package com.wewatch.api.dto;

import java.util.List;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;

public record MarkEpisodesRequest(
	@NotNull
	@Schema(description = "Target watched state for every episode listed")
	Boolean watched,
	@NotEmpty
	@Schema(description = "The episodes to update, grouped by season. Episodes not listed are left alone.")
	List<@NotNull @Valid SeasonEpisodes> seasons
) {

	public record SeasonEpisodes(
		@NotNull
		Integer seasonNumber,
		@NotEmpty
		List<@NotNull Integer> episodeNumbers
	) {
	}
}
