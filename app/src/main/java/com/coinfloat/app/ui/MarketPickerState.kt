package com.coinfloat.app.ui

import com.coinfloat.app.market.Exchange

/** What the chart's coin picker shows in place of rows. */
enum class PickerEmpty { LOADING_SYMBOLS, NO_MATCH, LOADING_MARKET, FAILED, NO_ROWS }

/**
 * The picker's empty state. [venue]: the venue filter of a ranking (null for every venue or the favorites);
 * [venueHasRows]: whether the market list holds any row of it. A download that failed used to show
 * "불러오는 중…" for as long as the sheet stayed open.
 */
fun pickerEmpty(
    searching: Boolean,
    symbolCount: Int,
    symbolsFailed: Boolean,
    venue: Exchange?,
    venueHasRows: Boolean,
    failedVenues: Set<Exchange>
): PickerEmpty = when {
    searching && symbolCount == 0 -> if (symbolsFailed) PickerEmpty.FAILED else PickerEmpty.LOADING_SYMBOLS
    searching -> PickerEmpty.NO_MATCH
    !venueHasRows -> if (if (venue == null) failedVenues.isNotEmpty() else venue in failedVenues) PickerEmpty.FAILED else PickerEmpty.LOADING_MARKET
    else -> PickerEmpty.NO_ROWS
}
