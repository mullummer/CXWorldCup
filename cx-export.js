/***************************************
 *
 * Export a race as an HTML file with plain tables, for copy-pasting into a spreadsheet.
 * Paste in the console while cx-live-timing.js is running, then:
 *
 *   downloadRaceHtml('MJ')                    // decimals with a dot:   40.1
 *   downloadRaceHtml('MJ', { decimal: ',' })  // decimals with a comma: 40,1 (Dutch Excel)
 *
 * The file has three tables: positions, segment times (seconds) and race time at each passing.
 * Open it in the browser, select a table, copy and paste into the spreadsheet.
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
    function buildTable(title, valueFn, lapFn) {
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
    body += buildTable('Positions', function (cell) {
        return cell.attr('pos') || '';
    });
    body += buildTable('Segment times (seconds)', function (cell) {
        return seconds(cell.attr('duration'));
    }, function (lapCell) {
        return seconds(lapCell.attr('duration'));
    });
    body += buildTable('Race time at each passing', function (cell) {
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
