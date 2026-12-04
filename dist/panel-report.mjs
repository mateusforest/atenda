// Export only the visible section's business fields. Keep user-entered text literal in spreadsheets.
function csvCell(value){
  let text=String(value??'');
  if(/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}

export function recordsCsv(section,records){
  const columns=[['Nome','name'],['Contato','contact'],['E-mail','email'],['Situação','status'],['Data','date']];
  if(section==='payments')columns.push(['Valor (R$)','amount']);
  if(section==='documents')columns.push(['Arquivo','filename']);
  columns.push(['Observações','notes']);
  const rows=records.filter(row=>row.section===section).map(row=>columns.map(([,key])=>{
    if(key==='filename')return row.file?.name;
    if(key==='amount'&&row.amount!==''&&row.amount!=null&&Number.isFinite(Number(row.amount)))
      return Number(row.amount).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false});
    return row[key];
  }));
  return [columns.map(([label])=>label),...rows].map(row=>row.map(csvCell).join(';')).join('\r\n');
}
