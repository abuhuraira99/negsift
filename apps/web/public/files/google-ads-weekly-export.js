/**
 * Weekly export for Negsift. A Google Ads script by Abu Huraira.
 *
 * It fills a Google Sheet with four tabs: search terms, Performance Max search terms, campaigns,
 * and conversions by day. Download each tab as CSV and drop it into Negsift.
 *
 * It only reads. Nothing in the account is changed.
 *
 * Set up: Google Ads, Tools, Bulk actions, Scripts, New script. Paste this, put the address of an
 * empty Google Sheet below, press Preview once, then schedule it weekly.
 */
var SHEET_URL = 'PASTE THE ADDRESS OF YOUR SHEET HERE';
var DAYS = 56; // Eight weeks. Less history means fewer decisions can be made.

function main() {
  var book = SpreadsheetApp.openByUrl(SHEET_URL);
  var span = period_();
  var where = " WHERE segments.date BETWEEN '" + span.from + "' AND '" + span.to + "'";
  var currency = AdsApp.currentAccount().getCurrencyCode();

  fill_(
    book,
    'Search terms',
    ['Day', 'Search term', 'Match type', 'Added/Excluded', 'Keyword', 'Campaign', 'Campaign type', 'Ad group', 'Impr.', 'Clicks', 'Currency code', 'Cost', 'Conversions', 'Conv. value'],
    'SELECT segments.date, search_term_view.search_term, search_term_view.status, segments.search_term_match_type,' +
      ' segments.keyword.info.text, campaign.name, ad_group.name, metrics.impressions, metrics.clicks,' +
      ' metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM search_term_view' + where + ' AND metrics.clicks > 0',
    function (r) {
      var keyword = r.segments.keyword && r.segments.keyword.info ? r.segments.keyword.info.text : '';
      return [r.segments.date, r.searchTermView.searchTerm, match_(r.segments.searchTermMatchType), status_(r.searchTermView.status), keyword, r.campaign.name, 'Search', r.adGroup.name].concat(numbers_(r, currency));
    }
  );
  fill_(
    book,
    'Performance Max',
    ['Day', 'Search term', 'Match type', 'Added/Excluded', 'Keyword', 'Campaign', 'Campaign type', 'Ad group', 'Impr.', 'Clicks', 'Currency code', 'Cost', 'Conversions', 'Conv. value'],
    'SELECT segments.date, campaign_search_term_view.search_term, campaign.name, metrics.impressions, metrics.clicks,' +
      ' metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign_search_term_view' + where +
      " AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND metrics.clicks > 0",
    function (r) {
      return [r.segments.date, r.campaignSearchTermView.searchTerm, 'Performance Max', 'None', '', r.campaign.name, 'Performance Max', ''].concat(numbers_(r, currency));
    }
  );
  fill_(
    book,
    'Campaigns',
    ['Day', 'Campaign', 'Campaign type', 'Currency code', 'Cost', 'Conversions'],
    'SELECT segments.date, campaign.name, campaign.advertising_channel_type, metrics.cost_micros, metrics.conversions FROM campaign' + where + ' AND metrics.cost_micros > 0',
    function (r) {
      return [r.segments.date, r.campaign.name, type_(r.campaign.advertisingChannelType), currency, money_(r.metrics.costMicros), Number(r.metrics.conversions || 0)];
    }
  );
  fill_(
    book,
    'Conversions',
    ['Day', 'Conversion action', 'Conversions (by conv. time)', 'Conv. value (by conv. time)', 'Currency code'],
    'SELECT segments.date, segments.conversion_action_name, metrics.conversions_by_conversion_date,' +
      ' metrics.conversions_value_by_conversion_date FROM customer' + where,
    function (r) {
      return [r.segments.date, r.segments.conversionActionName, Number(r.metrics.conversionsByConversionDate || 0), Number(r.metrics.conversionsValueByConversionDate || 0), currency];
    }
  );
}

/** Whole days up to yesterday, in the time zone of the account. */
function period_() {
  var zone = AdsApp.currentAccount().getTimeZone();
  var day = 24 * 60 * 60 * 1000;
  var now = new Date().getTime();
  return {
    from: Utilities.formatDate(new Date(now - DAYS * day), zone, 'yyyy-MM-dd'),
    to: Utilities.formatDate(new Date(now - day), zone, 'yyyy-MM-dd'),
  };
}

function fill_(book, name, header, query, toRow) {
  var sheet = book.getSheetByName(name) || book.insertSheet(name);
  var rows = [header];
  var found = AdsApp.search(query);
  while (found.hasNext()) rows.push(toRow(found.next()));
  sheet.clearContents();
  // Text format keeps searches such as "=free" or "1/2" as they were typed.
  var range = sheet.getRange(1, 1, rows.length, header.length);
  range.setNumberFormat('@');
  range.setValues(rows);
  Logger.log(name + ': ' + (rows.length - 1) + ' lines');
}

function numbers_(r, currency) {
  var m = r.metrics;
  return [Number(m.impressions || 0), Number(m.clicks || 0), currency, money_(m.costMicros), Number(m.conversions || 0), Number(m.conversionsValue || 0)];
}
function money_(micros) {
  return (Number(micros || 0) / 1e6).toFixed(2);
}
function match_(value) {
  var names = { EXACT: 'Exact match', NEAR_EXACT: 'Exact match (close variant)', PHRASE: 'Phrase match', NEAR_PHRASE: 'Phrase match (close variant)', BROAD: 'Broad match', AI_MAX: 'AI Max', PERFORMANCE_MAX: 'Performance Max' };
  return names[value] || '';
}
function status_(value) {
  return { ADDED: 'Added', EXCLUDED: 'Excluded', ADDED_EXCLUDED: 'Added/Excluded' }[value] || 'None';
}
function type_(value) {
  return { PERFORMANCE_MAX: 'Performance Max', SEARCH: 'Search', SHOPPING: 'Shopping', DISPLAY: 'Display', VIDEO: 'Video', DEMAND_GEN: 'Demand Gen' }[value] || String(value || '');
}
