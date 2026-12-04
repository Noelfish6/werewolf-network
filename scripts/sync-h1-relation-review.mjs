// Update the reviewed record and its derived tables in the existing H1 workbook.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {FileBlob,SpreadsheetFile} from '@oai/artifact-tool';
const out=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../outputs/H1_SNA');
const file=path.join(out,'H1_狼人杀关系网络数据.xlsx');
const workbook=await SpreadsheetFile.importXlsx(await FileBlob.load(file));
const previewDir=path.join(out,'_previews');await fs.mkdir(previewDir,{recursive:true});
async function render(name){const blob=await workbook.render({sheetName:'关系事件',range:'A151:I156',format:'png',scale:1.5});await fs.writeFile(path.join(previewDir,name),new Uint8Array(await blob.arrayBuffer()));}
await render('out9-before.png');
if(process.argv.includes('--before-only')){console.log('Rendered original H1 relation record');process.exit(0);}
const data=JSON.parse(await fs.readFile(path.join(out,'tables.json'),'utf8'));
const mapping=[['relation_events','关系事件'],['snapshot_dyads','全部快照单元'],['network_edges','快照边列表'],['review_issues','待核查'],['data_dictionary','字段说明']];
let changed=0;
for(const [key,name] of mapping){
 const sheet=workbook.worksheets.getItem(name),table=sheet.tables.items[0];
 const cols=table.getHeaderRowRange().values[0],existing=sheet.getUsedRange(true).values.slice(1).map(r=>r.slice(0,cols.length)),rows=data[key];
 if(rows.length<existing.length)throw Error('This review must not delete rows');
 if(rows.length>existing.length)table.rows.add(null,rows.slice(existing.length).map(r=>cols.map(c=>r[c]??'')));
 for(let i=0;i<rows.length;i++)for(let c=0;c<cols.length;c++){
  const value=rows[i][cols[c]]??'';
  if((existing[i]?.[c]??'')!==value){sheet.getRangeByIndexes(i+1,c,1,1).values=[[value]];changed++;}
 }
 if(key==='relation_events')sheet.getRangeByIndexes(153,0,1,cols.length).format.rowHeight=95;
 if(key==='review_issues'&&rows.length>existing.length)sheet.getRangeByIndexes(existing.length+1,0,rows.length-existing.length,cols.length).format.rowHeight=95;
 if(key==='network_edges'&&rows.length>existing.length)sheet.getRangeByIndexes(existing.length+1,0,rows.length-existing.length,cols.length).format.rowHeight=25;
}
workbook.recalculate();await render('out9-after.png');
console.log((await workbook.inspect({kind:'table',range:'关系事件!A154:I154',include:'values',tableMaxRows:1,tableMaxCols:9,maxChars:1300})).ndjson);
const result=await SpreadsheetFile.exportXlsx(workbook);await result.save(file);console.log('H1 reviewed/derived cells updated:',changed);
