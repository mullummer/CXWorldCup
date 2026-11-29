var races = {};
var evt;
var maxChronos = 25;
var maxLaps = 12;
var counter = 0;
var colorgrade = 1000; // 1000 = 1000ms = 1 sec. i.e. every different seconds gap will give a different color

// ticker
var tickerMessages = [];
var maxTickerMessages = 5;

// tabs
var selectedRace = null;
var userPickedTab = false; // once the user clicks a tab, stop auto-switching to live races

// gap graph: which rider is shown, redrawn after every update of that race
var gapGraphState = null; // { r, bib, hoverK }

// Guard against running the script twice on the same page:
// stop the previous polling loop and give this run its own id.
if (window.cxTimer) { clearTimeout(window.cxTimer); }
window.cxRunId = Date.now();

// get the event code from the href (e.g. 20221009_cro)
var l = document.location.href;
l = l.split('/event/');
if (l.length > 1) {
    evt = l[1].split('/')[0];
    console.log(evt);
    init();
} else {
    console.log('Run this script on chronorace page');
}

function init() {

    // check the available gender / age races
    $('li small').each(function () {
        var id = $(this).text();
        console.log('race:' + id);
        races[id] = {id : id, name: $(this).parent().find('span').text()};
    })

    for (var r in races) {
        races[r].records = {};      // best duration per chrono, to detect new segment records
        races[r].announced = {};    // dossards already announced as DNF
        races[r].initialized = false;
        races[r].lapsSeen = {};      // bib_lap keys of lap times already handled
        races[r].lapList = [];       // all lap times so far, to rank new laps
        races[r].urlStartlist = "https://prod.chronorace.be/api/results/xco/" + evt + "/registration/" + r;
        races[r].urlOverview = "https://prod.chronorace.be/api/results/xco/" + evt + "/overview/" + r;
        races[r].status = '';
        races[r].fastestLap = 0;
        races[r].lastLap = 3;
        races[r].lastChrono = 5;
        races[r].chronos = [];
    }

    // html framework (ticker, tabs, panels)
    framework();

    startListening();
    //console.log(races);
}


function startListening() {
    var runId = window.cxRunId;

    function tick() {
        // a newer run of the script has taken over
        if (window.cxRunId !== runId) { return; }

        var requests = [];
        for (var r in races) {
            var race = races[r];
            //log('Checking status for ' + r + ' - ' + race.name + ' - ' + race.status);
            switch(race.status) {
                case '':
                    // start status, get the startlist first
                    if(counter % 10 == 0) {
                        requests.push(checkStartlist(r));
                    }
                    break;
                case 'Startlist':
                    // startlist was loaded, check for overview
                    requests.push(loadOverview(r));
                    break;
                case 'InProgress':
                    // race is ongoing
                    requests.push(loadOverview(r));
                    break;
                case 'Arrivals' :
                    // first rider has finished
                    requests.push(loadOverview(r));
                    break;
                case 'NotStarted':
                    // Check for overview, but not that often
                    if(counter % 5 == 0) {
                        requests.push(loadOverview(r));
                    }
                    break;
                case 'Finished':
                    // Finished, do nothing
                    break;
                default:
                    console.log(race.status);

            }
        }
        counter++;

        // Schedule the next tick from the network callback instead of from this timer.
        // Chrome throttles timers that are started from inside other timers to once a minute
        // in tabs that have been hidden for 5+ minutes; a timer started from a network
        // response starts a fresh chain and keeps running every few seconds.
        Promise.allSettled(requests).then(function () {
            if (window.cxRunId !== runId) { return; }
            window.cxTimer = setTimeout(tick, 4000);
        });
    }

    tick();
}


function loadOverview(r) {
    var race = races[r];
    log('Checking for overview ['+race.name+']');
    return $.ajax({
        url: race.urlOverview,
        dataType: "json",
        async: true,
        race: r,
        success: function (data) {
            processData(this.race,data);
        },
        error: function (xhr, status) {
            log('Overview request failed for [' + races[this.race].name + '] (' + status + ')');
        }
    })
}


function processData(r, data) {
    log('Overview loaded for:' + r);
    //console.log(data);
    var race = races[r];
    var maxChrono = 0;
    var maxLap = 0;
    var expand = false;
    var updatedChronos = new Set();
    var newLaps = []; // laps completed since the last update

    // update status NotStarted, ?, Finished
    if (race.status !== data.Status) {
        // new status
        log('Status for [' + race.name + '] changed from [' + race.status + '] to [' + data.Status + ']');
        setStatus(r, data.Status);
    }

    for (var i=0; i<data.OverviewData.length; i++ ) {
        var d = data.OverviewData[i];
        var dossard = d.Dossard;

        // ticker: announce new DNFs (not the ones already there when the script started)
        if (d.Status === 'DNF' && !race.announced[dossard]) {
            race.announced[dossard] = true;
            if (race.initialized) {
                addTickerMessage(r, 'dnf', '<strong>DNF</strong> ' + riderName(r, dossard));
            }
        }

        if (d.CurrentSituation) {
            var pos = d.CurrentSituation.Pos;
            var lap = d.CurrentSituation.Lap;
            var chrono = d.CurrentSituation.LapLocation;
            var time = d.CurrentSituation.TotalTime;
            var gap = d.CurrentSituation.GapWithFirst;
            var newLocation = false;
            var row = $('#' + rowId(r, dossard));


            // show position
            $(row).find('.pos').html(pos);
            $(row).find('.gap').html(formatDuration(gap));

            // expand Table?
            if (chrono > maxChrono) { maxChrono = chrono };
            if (maxChrono > race.lastChrono) {
                races[r].lastChrono = maxChrono;
                expand = true;
            }
            if (lap > maxLap) { maxLap = lap };
            if (maxLap > race.lastLap) {
                races[r].lastLap = maxLap;
                expand = true;
            }

            // rider status
            var riderStatus = '';
            var riderTitle = 'Racing';
            if (d.Status !== 'OK') {
                // DNF or 80% rule
                riderStatus = d.Status;
                riderTitle = d.Status;
            } else if (!d.InRace) {
                // finished
                riderStatus = 'FINISHED';
                riderTitle = 'Finished';
            }
            $(row).find('.rider').attr('title',riderTitle);
            $(row).find('.rider').addClass(riderStatus);



            // cell info
            var cell = $(row).find('.l' + lap + '.c' + chrono);
            if (!cell.attr('time')) { newLocation = true };

            if (newLocation) {
                cell.html(pos);
                cell.attr('pos',pos);
                cell.attr('time',time);
                cell.attr('gap',gap);

                // remember what columns to color
                updatedChronos.add(chrono);
                // mark chrono as active
                races[r].chronos[chrono] = true;

                // previous cell & duration
                const previous = getPrevious(r,lap,chrono);
                const prevLap = previous.lap;
                const prevChrono = previous.chrono;
                const previousCell = $(row).find('.l'+prevLap+'.c'+prevChrono);
                // get duration
                const prev_time = parseInt(previousCell.attr('time'));
                const prev_gap = parseInt(previousCell.attr('gap'));
                if (time > prev_time && prev_time > 0) {
                    cell.attr('duration',time - prev_time);
                    cell.attr('gap_delta',gap - prev_gap);
                }

                // laptimes
                if (d.LapTimes) {
                    var lapCounter = 1;
                    for (var lt=0; lt<d.LapTimes.length; lt++) {
                        var lapTime = d.LapTimes[lt];
                        // sometimes the "laptime" between the start and first start-finish passage is added
                        // ignore laptime < 120 seconds
                        if (lapTime > 120000) {
                            $(row).find('.lap.l' + lapCounter).html(formatDuration(lapTime));
                            $(row).find('.lap.l' + lapCounter).attr('duration',lapTime);
                            if (lapTime < races[r].fastestLap || races[r].fastestLap == 0) {
                                races[r].fastestLap = lapTime;
                            }
                            // remember laps we haven't seen before, for the ticker
                            var lapKey = dossard + '_' + lapCounter;
                            if (!race.lapsSeen[lapKey]) {
                                race.lapsSeen[lapKey] = true;
                                newLaps.push({ duration: lapTime, bib: dossard, lap: lapCounter });
                            }
                            lapCounter++;
                        }
                    }
                }
                // color the row
                updateRow(row);

                $(cell).addClass('hand');
                $(cell).off('click', showDetails).on('click', showDetails);
            }
        }

    }

    // ticker: new lap times that rank in the top 3 of all laps in this race
    announceLaps(r, newLaps);

    // show extra laps or chronos?
    if (expand) {
        expandTable(r, races[r].lastChrono, races[r].lastLap);
    }

    // order by position.
    sortTable(document.getElementById('table_' + r),1);

    // mark the fastest lap(s)
    if (races[r].fastestLap > 0) {
        $('#table_'+r+' .fastest').removeClass('fastest');
        $('#table_'+r+' .lap[duration="'+races[r].fastestLap+'"]').addClass('fastest');
    }

    // color the chronos (each chrono only once per update)
    updatedChronos.forEach(function (c) {
        formatChrono(r, c);
    });

    // from now on, changes are news for the ticker
    races[r].initialized = true;

    // segment tabs below the table (new chronos may have become active) + live leaderboard
    renderSegmentTabs(r);
    refreshSegmentBoard(r);

    // live gap graph
    if (gapGraphState && gapGraphState.r === r) {
        showGapGraph(r, gapGraphState.bib, true);
    }
}

function formatChrono(r,chrono) {
    // find the overall record (it's better to remember it than searching)
    var record = 0;
    $('#table_' + r).find('.c' + chrono + '[duration]').each(function () {
        var duration = parseInt($(this).attr('duration'));
        if ((duration < record || record == 0) && duration > 0) {
            record = duration;
        }
    });

    // ticker: announce when an existing segment record is beaten
    var previousRecord = races[r].records[chrono] || 0;
    if (record > 0 && record !== previousRecord) {
        races[r].records[chrono] = record;
        if (previousRecord > 0 && record < previousRecord && races[r].initialized) {
            var recordCell = $('#table_' + r).find('.c' + chrono + '[duration="' + record + '"]').first();
            var info = cellInfo(recordCell);
            var rider = recordCell.parent().find('.rider').text();
            var improvement = ((previousRecord - record) / 1000).toFixed(1);
            addTickerMessage(r, 'record',
                '<strong>Segment record ' + segmentLabel(r, chrono) + '</strong> ' + rider +
                ' (lap ' + info.lap + ') ' + formatDuration(record, true) + ' (-' + improvement + 's)');
        }
    }

    // color the gap to the record
    $('#table_' + r).find('.c' + chrono + '[duration]').each(function () {
        var duration = parseInt($(this).attr('duration'));
        var gap = Math.floor((duration - record)/colorgrade); // milliseconds
        var bgcolor = '#f00';
        var color = '#000';
        switch(gap) {
            case 0: bgcolor = '#0f0'; break;
            case 1: bgcolor = '#3f3'; break;
            case 2: bgcolor = '#6f6'; break;
            case 3: bgcolor = '#9f9'; break;
            case 4: bgcolor = '#cfc'; break;
            case 5: bgcolor = '#fcc'; break;
            case 6: bgcolor = '#f99'; break;
            case 7: bgcolor = '#f66'; break;
            case 8: bgcolor = '#f33'; color = '#fff'; break;
            default: break;
        }
        if (duration == record) {
            bgcolor = '#B700FF';
            color = '#fff';
        }
        $(this).css('background-color',bgcolor);
        $(this).css('color',color);
    });
}



function showDetails() {
    var raceTime = parseInt($(this).attr('time'));
    var duration = parseInt($(this).attr('duration'));
    var position = parseInt($(this).attr('pos'));
    var gap = parseInt($(this).attr('gap'));
    var gap_delta = parseInt($(this).attr('gap_delta'));
    var riderName = $(this).parent().find('.rider').text();
    var race = $(this).closest('table').attr('race');
    var html = riderName + ' | <strong>Race time</strong> : ' + formatDuration(raceTime);

    // lap and chrono
    var classNames = $(this).attr('class');
    var lap = classNames.split('l')[1].split(' ')[0];
    var chrono = classNames.split('c')[2].split(' ')[0];
    var chronoInt = parseInt(chrono);
    if (chrono == 0) { chrono = 'finish'} else {chrono = 'Intermediate ' + chrono};
    html += ' | at ' + chrono + ' of lap ' + lap;
    if (duration) {
        html += ' | <strong>duration</strong> : ' + formatDuration(duration);
    }
    html += ' | <strong>position</strong> : ' + position;
    html += ' | <strong>gap</strong> : ' + formatDuration(gap);
    if (gap_delta) {
        html += ' (' + ((gap_delta < 0) ? '' : '+') + (Math.round(gap_delta/100) / 10) + ')'
    }

    // show the rider info and this cell's segment below the table
    $('#segdetail_' + race).html(html);
    selectSegment(race, chronoInt);
    var section = document.getElementById('segments_' + race);
    if (section) { section.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}


function updateRow(row) {
    // mark personal best row
    var personal = 0;
    var lapCount = 0;
    $(row).find('.lap').each(function() {
        var duration = parseInt($(this).attr('duration'));
        if (duration > 0) {
            lapCount++;
            if (personal == 0 || duration < personal) {
                personal = duration;
            }
        }
    })
    if (lapCount > 1) {
        $(row).find('.lap.personal').removeClass('personal');
        $(row).find('.lap[duration="'+personal+'"]').addClass('personal');
    }
}



function checkStartlist(r) {
    return $.ajax({
        url: races[r].urlStartlist,
        dataType : "json",
        async: true,
        race: r,
        success: function (data) {
            // rider data is available
            // console.log(data);
            // the startlist is an object keyed by bib number ({"4002": {...}, ...});
            // an empty one means it isn't published yet: keep checking
            if (data && Object.keys(data).length > 0) {
                log('Startlist loaded for ' + this.race);
                races[this.race].riders = data;
                buildTable(this.race);
                setStatus(this.race, 'Startlist');
            } else {
                log('No startlist found for ' + this.race)
            }

        },
        error: function (xhr, status) {
            log('Startlist request failed for ' + this.race + ' (' + status + ')');
        }
      })
}



function framework() {
    var style = document.createElement('style');
    style.innerHTML = '#app { padding: 5px; }';
    style.innerHTML += '.matrix td { font-size: 11px; padding-left: 2px; padding-right: 2px; border-bottom: 2px solid #eee; text-align: right }';
    style.innerHTML += '.matrix { border-collapse: collapse; }';

    // personal best
    style.innerHTML += '.matrix td.personal { border-bottom: 2px solid #00D800 }';
    // laps best
    style.innerHTML += '.matrix td.fastest { border-bottom: 2px solid #B700FF }';
    // header separator
    style.innerHTML += '.matrix .intermediates_row td { border-bottom: 1px solid #555; text-align: right}';
    style.innerHTML += '.matrix .intermediates_row td.lap { background-color:#ddd }';
    // rider
    style.innerHTML += '.matrix td.rider { text-align: left; cursor: pointer }\r\n';
    style.innerHTML += '.matrix td.rider:hover { text-decoration: underline }\r\n';
    style.innerHTML += '.matrix .DNF { background-color: #f00; color: #fff}\r\n';
    style.innerHTML += '.matrix .R80 { background-color: #444; color: #fff}\r\n';
    style.innerHTML += '.matrix .FINISHED { font-weight: bold }\r\n';
    style.innerHTML += '.matrix tr:hover .rider { border-bottom-color: #000 }\r\n';
    // lap times
    style.innerHTML += '.lap { font-weight: bold; border-left: 1px solid #ccc; border-right: 1px solid #ccc }\r\n';
    // pointer
    style.innerHTML += '.hand { cursor: pointer }\r\n';
    // leaderboard
    style.innerHTML += '.leaderboard { width: 800px }\r\n';

    // let's try to fix the first columns
    style.innerHTML += '.d { background-color: #fff; white-space: nowrap; position: sticky; left: 0; z-index: 1; background-clip: padding-box;  }\r\n';
    style.innerHTML += '.d:nth-child(1) { width: 150px; }\r\n';
    style.innerHTML += '.d:nth-child(2) { width: 20px; left: 150px; }\r\n';
    style.innerHTML += '.d:nth-child(3) { left: 170px; }\r\n';
    style.innerHTML += '.tablecontainer { overflow: auto; max-width: 100%}\r\n';
    style.innerHTML += '.matrix th { z-index: 2; position: sticky; top: 0; background: #e0e0e0;}\r\n';

    // header (ticker + tabs) stays on top while scrolling
    style.innerHTML += '#header { position: sticky; top: 0; z-index: 10; background: #fff; padding: 4px 0 0 0; border-bottom: 1px solid #999; }\r\n';

    // ticker
    style.innerHTML += '#ticker { font-size: 12px; margin-bottom: 6px; }\r\n';
    style.innerHTML += '#ticker .msg { padding: 2px 6px; margin-bottom: 1px; background: #f5f5f5; border-left: 4px solid #999; }\r\n';
    style.innerHTML += '#ticker .msg-record { border-left-color: #B700FF; }\r\n';
    style.innerHTML += '#ticker .msg-dnf { border-left-color: #f00; }\r\n';
    style.innerHTML += '#ticker .msg-lap { border-left-color: #257de0; }\r\n';
    style.innerHTML += '#ticker .msg-empty { color: #888; border-left-color: #ddd; }\r\n';
    style.innerHTML += '#ticker .msg-time { font-family: monospace; color: #555; margin-right: 8px; }\r\n';
    style.innerHTML += '#ticker .msg-race { font-weight: bold; margin-right: 8px; }\r\n';
    style.innerHTML += '#ticker .msg.new { animation: tickerflash 4s ease-out; }\r\n';
    style.innerHTML += '@keyframes tickerflash { from { background: #fff3a0; } to { background: #f5f5f5; } }\r\n';

    // tabs: grey = not started, green = live, red = finished
    style.innerHTML += '#tabs a.tab { display: inline-block; padding: 5px 12px; margin-right: 4px; border-radius: 4px 4px 0 0; color: #fff; cursor: pointer; font-size: 13px; text-decoration: none; user-select: none; }\r\n';
    style.innerHTML += '#tabs a.tab.st-waiting { background: #9e9e9e; }\r\n';
    style.innerHTML += '#tabs a.tab.st-live { background: #2e9d3a; }\r\n';
    style.innerHTML += '#tabs a.tab.st-finished { background: #d32f2f; }\r\n';
    style.innerHTML += '#tabs a.tab.selected { font-weight: bold; box-shadow: inset 0 -4px 0 #000; }\r\n';

    // segment tabs below the table
    style.innerHTML += '.segments { margin-top: 12px; }\r\n';
    style.innerHTML += '.segment-tabs a.segtab { display: inline-block; padding: 3px 9px; margin: 0 3px 3px 0; border-radius: 3px; background: #e6e6e6; color: #000; cursor: pointer; font-size: 12px; text-decoration: none; user-select: none; }\r\n';
    style.innerHTML += '.segment-tabs a.segtab:hover { background: #d0d0d0; }\r\n';
    style.innerHTML += '.segment-tabs a.segtab.selected { background: #333; color: #fff; font-weight: bold; }\r\n';
    style.innerHTML += '.segment-tabs .hint { color: #888; font-size: 12px; }\r\n';
    style.innerHTML += '.segment-detail { margin: 6px 0; font-size: 13px; }\r\n';

    // download links
    style.innerHTML += '.downloads { font-size: 12px; color: #666; margin: -6px 0 8px 0; }\r\n';
    style.innerHTML += '.downloads a { color: #257de0; cursor: pointer; text-decoration: underline; }\r\n';

    document.head.appendChild(style);

    $('body').html(
        '<div id=app>' +
            '<div id="header">' +
                '<div id="ticker"><div class="msg msg-empty">No messages yet</div></div>' +
                '<div id="tabs"></div>' +
            '</div>' +
            '<div id="legend"></div><div id="statusbar"></div><div id="content"></div>' +
        '</div>');
    $('#legend').html('<p>Colors green to red mark fast to slow duration.<br>' +
        'green = within 1 second of the sections best time.<br>' +
        'red = 9 seconds or more slower than the section best.<br>' +
        'purple is the section best.<br>' +
        'Purple underline is fastest lap. Green underline is personal best lap</p>');

    // one tab and one (hidden) panel per race
    var first = null;
    for (var r in races) {
        if (first === null) { first = r; }
        $('#tabs').append('<a class="tab st-waiting" id="tab_' + r + '" race="' + r + '" title="Waiting for startlist">' + races[r].name + '</a>');
        $('#content').append('<div class="race-panel" id="panel_' + r + '" style="display:none"></div>');
    }
    $('#tabs').on('click', 'a.tab', function () {
        userPickedTab = true;
        selectRace($(this).attr('race'));
    });
    if (first !== null) { selectRace(first); }

    // segment tabs (rebuilt on every update, so use one delegated handler)
    $('#content').on('click', '.segment-tabs a.segtab', function () {
        var r = $(this).attr('race');
        $('#segdetail_' + r).html(''); // the rider line belongs to a clicked cell
        selectSegment(r, parseInt($(this).attr('chrono')));
    });

    // download links above each table
    $('#content').on('click', '.downloads a', function () {
        downloadRaceHtml($(this).attr('race'), { decimal: $(this).attr('decimal') });
    });

    // click a rider's name: gap-to-leader graph
    $('#content').on('click', '.matrix td.rider', function () {
        var r = $(this).closest('table').attr('race');
        var bib = $(this).closest('tr').attr('id').split('_').pop();
        showGapGraph(r, bib);
    });

}


/***************************************
 *
 * Segment tabs
 *
 ***************************************/

// active segments in course order, identified by their end chrono: 1..lastChrono, then the finish (0)
function activeSegments(r) {
    var race = races[r];
    var list = [];
    for (var c = 1; c <= race.lastChrono; c++) {
        if (race.chronos[c]) { list.push(c); }
    }
    if (race.chronos[0]) { list.push(0); }
    return list;
}

function renderSegmentTabs(r) {
    var container = $('#segtabs_' + r);
    if (!container.length) { return; } // table not built yet
    var segments = activeSegments(r);
    if (segments.length === 0) {
        container.html('<span class="hint">Segments appear once riders pass the intermediates</span>');
        return;
    }
    var html = '';
    for (var i = 0; i < segments.length; i++) {
        var c = segments[i];
        html += '<a class="segtab' + (races[r].selectedSegment === c ? ' selected' : '') +
                '" race="' + r + '" chrono="' + c + '">' + segmentLabel(r, c) + '</a>';
    }
    container.html(html);
}

function selectSegment(r, chrono) {
    races[r].selectedSegment = chrono;
    renderSegmentTabs(r);
    refreshSegmentBoard(r);
}

function refreshSegmentBoard(r) {
    var chrono = races[r].selectedSegment;
    if (chrono === undefined || chrono === null) { return; }
    var html = segmentLeaderBoard(r, chrono);
    $('#segboard_' + r).html(html || '<p class="hint">No complete times for this segment yet</p>');
}


/***************************************
 *
 * Tabs & status
 *
 ***************************************/

function selectRace(r) {
    selectedRace = r;
    $('.race-panel').hide();
    $('#panel_' + r).show();
    $('#tabs a.tab').removeClass('selected');
    $('#tab_' + r).addClass('selected');
}

function statusClass(status) {
    switch (status) {
        case 'InProgress':
        case 'Arrivals':
            return 'st-live';
        case 'Finished':
            return 'st-finished';
        default:
            return 'st-waiting'; // '', Startlist, NotStarted
    }
}

function setStatus(r, status) {
    races[r].status = status;
    var cls = statusClass(status);
    $('#tab_' + r)
        .removeClass('st-waiting st-live st-finished')
        .addClass(cls)
        .attr('title', status || 'Waiting for startlist');
    // follow a race that goes live, until the user picks a tab themselves
    if (cls === 'st-live' && !userPickedTab) {
        selectRace(r);
    }
}


/***************************************
 *
 * Ticker
 *
 ***************************************/

function addTickerMessage(r, type, text) {
    tickerMessages.unshift({ time: getCurrentTime(), race: races[r].name, type: type, text: text });
    if (tickerMessages.length > maxTickerMessages) {
        tickerMessages.length = maxTickerMessages;
    }
    renderTicker();
    log('[ticker] ' + races[r].name + ': ' + $('<div>' + text + '</div>').text());
}

function renderTicker() {
    var html = '';
    for (var i = 0; i < tickerMessages.length; i++) {
        var m = tickerMessages[i];
        html += '<div class="msg msg-' + m.type + (i === 0 ? ' new' : '') + '">' +
            '<span class="msg-time">' + m.time + '</span>' +
            '<span class="msg-race">' + m.race + '</span>' +
            m.text + '</div>';
    }
    $('#ticker').html(html);
}

// A new lap is announced when it's the fastest, 2nd or 3rd fastest lap of the race so far
// (every lap counts, so one rider can hold more than one spot).
// The first 3 laps of the race only fill the top 3 and are not announced,
// the same way the first time through a segment only sets the starting record.
function announceLaps(r, newLaps) {
    var race = races[r];
    var labels = ['Fastest lap', '2nd fastest lap', '3rd fastest lap'];
    newLaps.sort(function (a, b) { return a.duration - b.duration; });
    newLaps.forEach(function (nl) {
        var faster = race.lapList.filter(function (x) { return x.duration < nl.duration; });
        var established = race.lapList.length >= 3;
        race.lapList.push(nl);
        var rank = faster.length + 1;
        if (!race.initialized || !established || rank > 3) { return; }

        var text = '<strong>' + labels[rank - 1] + '</strong> ' + riderName(r, nl.bib) +
                   ' (lap ' + nl.lap + ') ' + formatDuration(nl.duration, true);
        if (rank > 1) {
            var best = Math.min.apply(null, faster.map(function (x) { return x.duration; }));
            text += ' (+' + ((nl.duration - best) / 1000).toFixed(1) + 's)';
        }
        addTickerMessage(r, 'lap', text);
    });
}

function riderName(r, dossard) {
    var name = $('#' + rowId(r, dossard) + ' .rider').text();
    return name || ('#' + dossard);
}

function segmentLabel(r, chrono) {
    var from = getPrevious(r, 1, chrono).chrono;
    return (from == 0 ? 'S/F' : from) + ' → ' + (chrono == 0 ? 'F' : chrono);
}

// row ids include the race, so equal bib numbers in different categories don't collide
function rowId(r, dossard) {
    return 'r_' + r + '_' + dossard;
}


function buildTable(id) {
    // id = ME, WE, MJ, .....
    var race = races[id];
    var html = '<h3>'+race.name+'</h3>';
    html += '<div class="downloads">Download for spreadsheet: ' +
            '<a race="' + id + '" decimal=".">decimal point (40.1)</a> · ' +
            '<a race="' + id + '" decimal=",">decimal comma (40,1)</a></div>';
    var tableId = 'table_' + id;
    html += '<div class="tablecontainer">'
    html += '<table class="matrix" id="'+tableId+'" race="'+id+'">';
    // c0_0 is the first start-finish
    var manyCells = '<td class="c c0 l0"></td>';
    // 0_0, 1_1, 1_2, 1_3, ......, 1_0, 2_1, ....
    for (var lp=1; lp <= maxLaps; lp++) {
        // laps
        for (var c=1; c <= maxChronos; c++) {
            // intermediates
            manyCells += '<td class="c l' + lp + ' c' + c + '"></td>';
        }
        // finish of the lap
        manyCells += '<td class="c l' + lp + ' c0"></td>';
        // Lap column
        manyCells += '<td class="lap l' + lp + '"></td>';
    }
    html += '<thead>';
    html += '<tr class="intermediates_row"><td class="d"></td><td class="d"></td><td class="d"></td>' + manyCells + '</tr>';
    html += '</thead>';
    html += '<tbody>';
    var riders = races[id].riders;
    for (var riderIndex in riders) {
        html += '<tr class="data_row" id="' + rowId(id, riders[riderIndex].Dossard) + '">';
        html += '<td class="rider d">'+riders[riderIndex].Nom+'</td><td class="pos d"></td><td class="gap d"></td>';
        html += manyCells;
        html += '</tr>';
    }
    html += '</tbody></table></div>';
    // segment section below the table
    html += '<div class="segments" id="segments_' + id + '">' +
                '<div class="segment-tabs" id="segtabs_' + id + '"></div>' +
                '<div class="segment-detail" id="segdetail_' + id + '"></div>' +
                '<div class="segment-board" id="segboard_' + id + '"></div>' +
            '</div>';
    $('#panel_' + id).html(html);

    // hide some cells
    for (var i=race.lastChrono + 1; i <= maxChronos; i++) {
        $('#' + tableId + ' .c' + i).hide();
    }
    for (var i=race.lastLap + 1; i <= maxLaps; i++) {
        $('#' + tableId + ' .l' + i).hide();
    }

    // fill the header
    for (var lp=1; lp <= maxLaps; lp++) {
        $('#' + tableId + ' .intermediates_row .lap.l' + lp).html('lap ' + lp);
    }
    $('#' + tableId + ' .intermediates_row .c0').html('F');
    for (var c=1; c <= maxChronos; c++) {
        $('#' + tableId + ' .intermediates_row .c' + c).html(c);
    }
}


function cellInfo(cell) {
    // cell info from onclick
    var result = {};

    // get selected cell info
    const classNames = $(cell).attr('class');
    result.lap = parseInt(classNames.split('l')[1].split(' ')[0]);
    result.chrono = parseInt(classNames.split('c')[2].split(' ')[0]);
    result.raceId = $(cell).closest('table').attr('race');

    return result;
}


function getPrevious(raceId, lap, chrono) {
    const race = races[raceId];
    var result = {};

    // find the previous cell
    // intermediates can be offline. For example intermediates 3 and 5 may not be functioning, we'll try to ignore them
    // Current, StartFinish and lastIntermediate are assumed active
    // An intermediate may be active, but data still may be missing
    var found = false;
    var prevLap = lap;
    var prevChrono = chrono;
    var steps = 0;

    while (!found && steps <= 2 && (prevLap > 0 || prevChrono > 0)) {
        if (prevChrono == 0) {
            // start-finish
            prevChrono = race.lastChrono;
            found = true;
        } else if (prevChrono == 1) {
            prevChrono--;
            prevLap--;
            found = true;
        } else {
            prevChrono--;
        }

        if (race.chronos[prevChrono]) {
            // the chrono is active
            found = true;
        }
        steps++;
    }

    result.lap = prevLap;
    result.chrono = prevChrono;

    return result;

}

function expandTable(r,chrono,lap) {
    for (var lp=1; lp<=Math.max(lap,3); lp++) {
        for (var c=0; c<=chrono; c++) {
            $('#table_' + r + ' .l' + lp + '.c' + c).show();
        }
        $('#table_' + r + ' .lap.l' + lp).show();
    }
}

function segmentLeaderBoard(r, chrono, chronoFrom) {
    const tableId = '#table_' + r;
    var html = '';

    var leaderBoard = [];

    // note: 0 (start-finish) is a valid chronoFrom, so only fall back when nothing was passed
    if (chronoFrom === undefined || chronoFrom === false) {
        const previous = getPrevious(r,1,chrono);
        chronoFrom = previous.chrono;
    }

    $(tableId + ' .c.c' + chrono).each(function () {
        var startTime;
        var finishTime;
        var duration;
        var lap;
        var rider;
        var lapFrom;

        // collect the durations
        if ($(this).attr('time')) {
            var info = cellInfo(this);

            lap = info.lap;
            lapFrom = lap;
            if (chronoFrom == 0) lapFrom = lap - 1;


            // check if the starting intermediate exists
            var cell = $(this).parent().find('.l'+lapFrom + '.c' + chronoFrom);
            if ($(cell).attr('time')) {
                // start and finish has data
                startTime = parseInt($(cell).attr('time'));
                finishTime = parseInt($(this).attr('time'));
                duration = finishTime - startTime;
                rider = $(this).parent().find('.rider').text();

                if (finishTime > startTime) {
                    leaderBoard.push(
                        {
                            "duration" : duration,
                            "startTime" : startTime,
                            "finishTime" : finishTime,
                            "lap" : lap,
                            "rider" : rider
                        }
                    );
                }
            }
        }
    })
    if (leaderBoard.length > 0) {

        // order by duration
        leaderBoard.sort((a, b) => a.duration - b.duration);

        html += '<h4>Segment leaderboard [chrono ' + ((chronoFrom == 0) ? 'start' : chronoFrom) + ' - ' + ((chrono == 0) ? 'finish' : chrono) +']</h4><table class="leaderboard">'
        for (var i=0; i < Math.min(20,leaderBoard.length); i++) {
            var row = leaderBoard[i];
            html += '<tr><td>' + (i+1) + '</td><td>' + row.rider + '</td><td>lap ' + row.lap + '</td><td>' + formatDuration(row.duration,true) + '</td>';
            html += '<td>(' + formatDuration(row.startTime) + ' -  ' + formatDuration(row.finishTime) + ')</td></tr>\r\n'
        }
        html += '</table>'
    }
    return html;
}


/***************************************
 *
 * Gap-to-leader graph (click a rider's name)
 *
 ***************************************/

function showGapGraph(r, who, quiet) {
    // quiet = live redraw after an update: no console messages
    var race = races[r];
    var table = $('#table_' + r);
    if (!race || !table.length) {
        console.log('No table for race ' + r + '. Races: ' + Object.keys(races).join(', '));
        return;
    }

    // --- find the rider: bib number, or part of the name ---
    var rows = table.find('tbody tr').filter(function () {
        var bib = this.id.split('_').pop();
        var name = $(this).find('.rider').text().toLowerCase();
        return String(who) === bib || (typeof who === 'string' && name.indexOf(who.toLowerCase()) >= 0);
    });
    if (rows.length === 0) { console.log('No rider found for "' + who + '"'); return; }
    if (rows.length > 1) {
        console.log('More than one rider matches "' + who + '": ' +
            rows.map(function () { return $(this).find('.rider').text(); }).get().join(', ') +
            '. Use more of the name or the bib number.');
        return;
    }
    var row = rows.first();
    var bib = row.attr('id').split('_').pop();

    // remember the rider for live updates; keep the hovered point when it's the same rider
    var sameRider = gapGraphState && gapGraphState.r === r && gapGraphState.bib === bib;
    gapGraphState = { r: r, bib: bib, hoverK: sameRider ? gapGraphState.hoverK : null };
    var riderName = row.find('.rider').text();

    // --- columns in course order: active intermediates, then the finish, per lap ---
    var chronos = [];
    for (var c = 1; c <= race.lastChrono; c++) { if (race.chronos[c]) { chronos.push(c); } }
    chronos.push(0);
    var cols = [];
    for (var l = 1; l <= race.lastLap; l++) {
        chronos.forEach(function (ch) { cols.push({ lap: l, chrono: ch }); });
    }

    // --- the rider's passings with a gap ---
    var points = [];
    cols.forEach(function (col, i) {
        var cell = row.find('.c.l' + col.lap + '.c' + col.chrono);
        var gap = parseInt(cell.attr('gap'));
        if (cell.attr('time') && !isNaN(gap)) {
            points.push({ i: i, lap: col.lap, chrono: col.chrono, gap: gap,
                          pos: cell.attr('pos'), time: parseInt(cell.attr('time')) });
        }
    });
    if (points.length === 0) {
        // the graph appears with the rider's first passing
        $('#gapgraph').remove(); // don't leave another rider's graph on screen
        if (!quiet) { console.log('No passings with a gap yet for ' + riderName + '; the graph appears after the first passing'); }
        return;
    }

    // --- layout ---
    var W = 900, H = 300;
    var m = { left: 58, right: 20, top: 16, bottom: 34 };
    var plotW = W - m.left - m.right, plotH = H - m.top - m.bottom;
    var lastIndex = Math.max(cols.length - 1, 1);
    function x(i) { return m.left + (i / lastIndex) * plotW; }

    // y: 0 (leading) at the bottom, bigger gaps go up; nice tick step
    var maxGap = Math.max.apply(null, points.map(function (p) { return p.gap; }));
    var steps = [5, 10, 15, 30, 60, 120, 300, 600].map(function (s) { return s * 1000; });
    var step = steps[steps.length - 1];
    for (var s = 0; s < steps.length; s++) { if (maxGap / steps[s] <= 5) { step = steps[s]; break; } }
    var yMax = Math.max(step, Math.ceil(maxGap / step) * step);
    function y(gap) { return m.top + plotH - (gap / yMax) * plotH; }
    function gapLabel(ms) { return ms < 60000 ? '+' + Math.round(ms / 1000) + 's' : '+' + formatDuration(ms); }
    function where(p) { return 'Lap ' + p.lap + ' · ' + (p.chrono === 0 ? 'finish' : 'intermediate ' + p.chrono); }

    var ink = '#191919', ink2 = '#666666', grid = '#e6e6e6', series = '#257de0', surface = '#ffffff';
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="display:block;font:11px sans-serif">';

    // horizontal gridlines + y labels
    for (var g = 0; g <= yMax; g += step) {
        svg += '<line x1="' + m.left + '" x2="' + (W - m.right) + '" y1="' + y(g) + '" y2="' + y(g) + '" stroke="' + grid + '"/>';
        svg += '<text x="' + (m.left - 6) + '" y="' + (y(g) + 4) + '" text-anchor="end" fill="' + ink2 + '">' + (g === 0 ? 'leader' : gapLabel(g)) + '</text>';
    }
    // lap separators (at each lap's finish) + lap labels
    var perLap = chronos.length;
    for (var lp = 1; lp <= race.lastLap; lp++) {
        var startI = (lp - 1) * perLap, endI = lp * perLap - 1;
        if (lp < race.lastLap) {
            svg += '<line x1="' + x(endI) + '" x2="' + x(endI) + '" y1="' + m.top + '" y2="' + (H - m.bottom) + '" stroke="' + grid + '" stroke-dasharray="3 3"/>';
        }
        svg += '<text x="' + ((x(startI) + x(endI)) / 2) + '" y="' + (H - m.bottom + 18) + '" text-anchor="middle" fill="' + ink2 + '">lap ' + lp + '</text>';
    }
    // crosshair (moved on hover)
    svg += '<line id="gg_cross" x1="0" x2="0" y1="' + m.top + '" y2="' + (H - m.bottom) + '" stroke="' + ink2 + '" stroke-width="1" visibility="hidden"/>';
    // line + markers (2px line, 8px markers with a surface ring)
    var d = points.map(function (p, k) { return (k ? 'L' : 'M') + x(p.i).toFixed(1) + ' ' + y(p.gap).toFixed(1); }).join(' ');
    svg += '<path d="' + d + '" fill="none" stroke="' + series + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    points.forEach(function (p) {
        svg += '<circle cx="' + x(p.i) + '" cy="' + y(p.gap) + '" r="4" fill="' + series + '" stroke="' + surface + '" stroke-width="2"/>';
    });
    // direct label on the latest point only
    var last = points[points.length - 1];
    svg += '<text x="' + Math.min(x(last.i) + 8, W - m.right) + '" y="' + Math.max(y(last.gap) - 8, m.top + 10) + '" text-anchor="' + (x(last.i) > W - 80 ? 'end' : 'start') + '" fill="' + ink + '" font-weight="bold">' +
           (last.gap === 0 ? 'leading' : gapLabel(last.gap)) + '</text>';
    // hit targets bigger than the marks
    points.forEach(function (p, k) {
        svg += '<circle class="gg_hit" data-k="' + k + '" cx="' + x(p.i) + '" cy="' + y(p.gap) + '" r="12" fill="transparent" style="cursor:pointer"/>';
    });
    svg += '</svg>';

    // --- panel ---
    $('#gapgraph').remove();
    var panel = $(
        '<div id="gapgraph" style="position:fixed;left:10px;right:10px;bottom:10px;z-index:20;background:' + surface +
        ';border:1px solid #ccc;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.15);padding:8px 12px;font-family:sans-serif;color:' + ink + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:baseline">' +
                '<div><strong>Gap to leader: ' + riderName + '</strong> <span style="color:' + ink2 + ';font-size:12px">' + race.name +
                ' · at each passing · updated ' + getCurrentTime() + '</span></div>' +
                '<a id="gapgraph_close" style="cursor:pointer;font-size:18px;color:' + ink2 + ';text-decoration:none">×</a>' +
            '</div>' +
            '<div style="position:relative;max-width:' + W + 'px">' + svg +
                '<div id="gapgraph_tip" style="position:absolute;display:none;pointer-events:none;background:' + ink +
                ';color:#fff;font-size:12px;padding:4px 7px;border-radius:4px;white-space:nowrap"></div>' +
            '</div>' +
        '</div>');
    $('body').append(panel);
    $('#gapgraph_close').on('click', function () {
        $('#gapgraph').remove();
        gapGraphState = null; // stop live updates
    });

    // --- hover: crosshair + tooltip ---
    var svgEl = panel.find('svg')[0];
    panel.find('.gg_hit').on('mouseenter', function () {
        var k = parseInt($(this).attr('data-k'));
        var p = points[k];
        if (gapGraphState) { gapGraphState.hoverK = k; }
        var scale = svgEl.getBoundingClientRect().width / W;
        var tipTop = y(p.gap) * scale - 44;
        if (tipTop < 0) { tipTop = y(p.gap) * scale + 14; } // near the top: show it below the point
        $('#gg_cross').attr({ x1: x(p.i), x2: x(p.i), visibility: 'visible' });
        $('#gapgraph_tip').html(where(p) + '<br><strong>' + (p.gap === 0 ? 'leading' : gapLabel(p.gap)) + '</strong>' +
                                ' · pos ' + p.pos + ' · race time ' + formatDuration(p.time))
            .css({ left: Math.min(x(p.i) * scale + 10, svgEl.getBoundingClientRect().width - 220), top: tipTop })
            .show();
    }).on('mouseleave', function () {
        if (gapGraphState) { gapGraphState.hoverK = null; }
        $('#gg_cross').attr('visibility', 'hidden');
        $('#gapgraph_tip').hide();
    });

    // after a live redraw, put the tooltip back on the point the mouse was on
    if (gapGraphState && gapGraphState.hoverK !== null && gapGraphState.hoverK < points.length) {
        panel.find('.gg_hit[data-k="' + gapGraphState.hoverK + '"]').trigger('mouseenter');
    }
}


/***************************************
 *
 * Download a race as HTML tables, for copy-pasting into a spreadsheet
 *
 ***************************************/

function downloadRaceHtml(r, options) {
    options = Object.assign({ decimal: '.' }, options || {});
    var race = races[r];
    var table = $('#table_' + r);
    if (!race || !table.length) {
        console.log('No table for race ' + r + '. Races: ' + Object.keys(races).join(', '));
        return;
    }

    // columns: the intermediates that have had data, in course order, then the finish
    var chronos = [];
    for (var c = 1; c <= race.lastChrono; c++) {
        if (race.chronos[c]) { chronos.push(c); }
    }
    chronos.push(0);

    function esc(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    function seconds(ms) {
        ms = parseInt(ms);
        return isNaN(ms) ? '' : (ms / 1000).toFixed(1).replace('.', options.decimal);
    }
    // always h:mm:ss.t, so spreadsheets don't read 6:28 as 6 hours 28 minutes
    function clock(ms) {
        ms = parseInt(ms);
        if (isNaN(ms)) { return ''; }
        var h = Math.floor(ms / 3600000);
        var m = Math.floor((ms % 3600000) / 60000);
        var s = Math.floor((ms % 60000) / 1000);
        var t = Math.floor((ms % 1000) / 100);
        return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + options.decimal + t;
    }
    // the gap column shows m:ss (or h:mm:ss); add the hours when missing
    function gapWithHours(text) {
        text = text.trim();
        return (text.split(':').length === 2) ? '0:' + text.padStart(5, '0') : text;
    }

    // one table; valueFn(cell) gives the value per passing, lapFn(lapCell) the value per lap (optional)
    function buildExportTable(title, valueFn, lapFn) {
        var h = '<h2>' + esc(title) + '</h2><table><tr><th>Pos</th><th>Bib</th><th>Rider</th><th>Status</th><th>Gap</th>';
        for (var l = 1; l <= race.lastLap; l++) {
            chronos.forEach(function (c) {
                h += '<th>L' + l + ' ' + (c === 0 ? 'F' : 'I' + c) + '</th>';
            });
            if (lapFn) { h += '<th>Lap ' + l + '</th>'; }
        }
        h += '</tr>';

        table.find('tbody tr').each(function () {
            var row = $(this);
            h += '<tr>' +
                '<td>' + esc(row.find('.pos').text()) + '</td>' +
                '<td>' + esc(this.id.split('_').pop()) + '</td>' +
                '<td>' + esc(row.find('.rider').text()) + '</td>' +
                '<td>' + esc(row.find('.rider').attr('title') || '') + '</td>' +
                '<td>' + esc(gapWithHours(row.find('.gap').text())) + '</td>';
            for (var l = 1; l <= race.lastLap; l++) {
                chronos.forEach(function (c) {
                    h += '<td>' + esc(valueFn(row.find('.c.l' + l + '.c' + c))) + '</td>';
                });
                if (lapFn) { h += '<td>' + esc(lapFn(row.find('.lap.l' + l))) + '</td>'; }
            }
            h += '</tr>';
        });
        return h + '</table>';
    }

    var body = '';
    body += buildExportTable('Positions', function (cell) {
        return cell.attr('pos') || '';
    });
    body += buildExportTable('Segment times (seconds)', function (cell) {
        return seconds(cell.attr('duration'));
    }, function (lapCell) {
        return seconds(lapCell.attr('duration'));
    });
    body += buildExportTable('Race time at each passing', function (cell) {
        return clock(cell.attr('time'));
    });

    var title = race.name + ' (' + evt + ')';
    var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title>' +
        '<style>body{font-family:sans-serif;font-size:12px}table{border-collapse:collapse;margin-bottom:24px}' +
        'td,th{border:1px solid #ccc;padding:2px 5px;text-align:right;white-space:nowrap}' +
        'td:nth-child(3),th:nth-child(3){text-align:left}</style></head><body>' +
        '<h1>' + esc(title) + '</h1><p>Exported ' + new Date().toLocaleString() + '</p>' +
        body + '</body></html>';

    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = evt + '_' + r + '.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    log('Downloaded ' + a.download);
}


/***************************************
 *
 * Common functions
 *
 ***************************************/



function playBeep(frequency = 440, duration = 500) {
    // Create an audio context
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

    // Create an oscillator node (for generating sound)
    const oscillator = audioCtx.createOscillator();

    // Set the frequency of the beep (440Hz is a common pitch, like an A note)
    oscillator.frequency.setValueAtTime(frequency, audioCtx.currentTime);

    // Connect the oscillator to the audio context's destination (speakers)
    oscillator.connect(audioCtx.destination);

    // oscillator.type = 'square'; // Types: 'sine', 'square', 'sawtooth', 'triangle'

    // Start the sound
    oscillator.start();

    // Stop the sound after the duration specified in milliseconds
    setTimeout(() => {
        oscillator.stop();
        audioCtx.close(); // Close the audio context when done to save resources
    }, duration);
}



function sortTable(table, columnIndex) {
    if (!table) return; // table not built yet (no startlist)
    const tbody = table.tBodies[0]; // Get the first <tbody> of the table
    const rowsArray = Array.from(tbody.rows); // Convert rows to an array for sorting

    // Sort rows based on the specified column (convert cell content to a number)
    rowsArray.sort((rowA, rowB) => {
      var cellA = parseInt(rowA.cells[columnIndex].textContent, 10);
      var cellB = parseInt(rowB.cells[columnIndex].textContent, 10);
      // DNS / DNF
      if (!cellA) {cellA = 999};
      if (!cellB) {cellB = 999};
      return cellA - cellB;
    });

    // Append sorted rows back to the tbody
    rowsArray.forEach(row => tbody.appendChild(row));
}



function log(msg) {
    console.log(getCurrentTime() + ' ' + msg);
}


function getCurrentTime() {
    const now = new Date();

    // Get hours, minutes, and seconds
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');

    // Return in HH:MM:SS format
    return `${hours}:${minutes}:${seconds}`;
}

function formatDuration(milliseconds, showTenths = false) {
    // Calculate total seconds, minutes, and hours
    const totalSeconds = Math.floor(milliseconds / 1000);
    const tenths = Math.floor((milliseconds % 1000) / 100); // Tenths of a second
    const seconds = totalSeconds % 60;
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const hours = Math.floor(totalSeconds / 3600);

    // Format seconds with leading zero
    const formattedSeconds = String(seconds).padStart(2, '0');
    const formattedTenths = String(tenths);

    // Return the formatted string based on duration
    if (hours > 0) {
        // Include leading zeros for minutes and seconds when hours are present
        const formattedMinutes = String(minutes).padStart(2, '0');
        if (showTenths) {
            return `${hours}:${formattedMinutes}:${formattedSeconds}.${formattedTenths}`;
        } else {
            return `${hours}:${formattedMinutes}:${formattedSeconds}`;
        }
    } else {
      // No leading zero for minutes when less than an hour
      if (showTenths) {
        return `${minutes}:${formattedSeconds}.${formattedTenths}`;
      } else {
        return `${minutes}:${formattedSeconds}`;
      }
    }
  }
