const padEnd = (str, len, char = ' ') => String(str || '').padEnd(len, char);
const padStart = (str, len, char = '0') => String(str || '').padStart(len, char);

const formatAmount = (num, length = 13) => {
  const val = parseFloat(num) || 0;
  const wholePart = Math.floor(val).toString();
  return padStart(wholePart, length, '0') + ',00';
};

const generateValidIban = (id) => {
  const bban = "80000" + id.padStart(15, '0');
  const numericString = bban + "281000";
  const mod = BigInt(numericString) % 97n;
  const checkDigits = 98n - mod;
  const checkStr = checkDigits.toString().padStart(2, '0');
  return `SA${checkStr}${bban}`;
};

const DEFAULT_SIGNATURE = "n3LPagZwjMBDXspIuzdSrS/E7XdNBK5qvJa4FkwRDLYqmvwSwB0TuEHHjQvMI2OOpjyE8UXagCyz2A7hZDdyvhvuYzJgRDu89vE4C6s/P66JBQht4yJeBsBufMlLWh7VeykYfaaIVrMVowg7ATTQmXXyAC4l4RhH7GXWfUqKV/0P9+XyGE39PAQCvVHrLHUFhQT19Rkkn2DIAcQIsyl49Xzl+AyvZ5cv1htkE9NbYYWPrVNybo1cVGKn0YIpq0txXuZTft46kMGhu6Mh4BYLPZixD775Qg5Mo1yfECJlSgkY509R7BCTPDNxktcaku4OcVLLM9K8OKbndgT5he52Bw==";

function buildFileContent(unifiedNumber, employeesText, options = {}) {
  const saudiSalary = options.saudiSalary || 4000;
  const expatSalary = options.expatSalary || 400;
  
  const company = {
    bankCode: 'PMS',
    companyId: '00077382',
    companyIban: 'SA4480000263608016562615',
    date: new Date().toISOString().slice(0, 10).replace(/-/g, ''),
    ...options.company
  };

  const batchReference = options.batchReference || `${unifiedNumber} | 1`;

  const lines = employeesText.split('\n').map(l => l.replace('\r', '')).filter(l => l.trim());
  if (lines.length === 0) return { error: 'لا يوجد نص صالح للعمل عليه.' };

  const parseSaudiAmount = (str) => {
    if (!str) return 0;
    return parseFloat(str.replace(',', '.')) || 0;
  };

  let totalAmount = 0;
  const finalEmployeeLines = [];
  let headerLineStr = null;
  let isWpsFormat = false;

  if (lines[0].includes('\tSAR\t') || lines[0].includes('\tPMS\t') || lines[0].includes('RJHI\t')) {
    isWpsFormat = true;
    headerLineStr = lines[0];
  }

  const usedIds = new Set();
  let currentName = '';

  for (let i = (isWpsFormat ? 1 : 0); i < lines.length; i++) {
    let line = lines[i];
    if (line.trim() === '-') continue;
    if (line.length > 100 && /^[A-Za-z0-9+/=]+$/.test(line.trim())) continue;

    if (line.includes('الاسم:')) {
      currentName = line.split('الاسم:')[1].trim();
    }

    const cols = line.split('\t');
    
    if (cols.length >= 10) {
      const idColIndex = cols.findIndex(c => /^\d{10}$/.test(c.trim()));
      if (idColIndex !== -1 && cols[1] && cols[1].trim().startsWith('SA')) {
        const nationalId = cols[idColIndex].trim();
        if (!usedIds.has(nationalId)) {
          usedIds.add(nationalId);
          const isSaudi = nationalId.startsWith('1');
          const basic = isSaudi ? parseFloat(saudiSalary) : parseFloat(expatSalary);
          const housing = parseSaudiAmount(cols[7]);
          const other = parseSaudiAmount(cols[8]);
          const deduc = parseSaudiAmount(cols[9]);
          const net = basic + housing + other - deduc;
          totalAmount += net;

          cols[0] = formatAmount(net, cols[0].length > 3 ? cols[0].length - 3 : 13);
          cols[6] = formatAmount(basic, cols[6].length > 3 ? cols[6].length - 3 : 10);
          
          finalEmployeeLines.push(cols.join('\t'));
        }
        currentName = '';
        continue;
      }
    }

    const englishText = line.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    const idRegex = /(?:^|\D)(\d{10})(?:\D|$)/g;
    let match;
    while ((match = idRegex.exec(englishText)) !== null) {
      const id = match[1];
      if (!usedIds.has(id)) {
        usedIds.add(id);
        const isSaudi = id.startsWith('1');
        const basic = isSaudi ? parseFloat(saudiSalary) : parseFloat(expatSalary);
        const net = basic;
        totalAmount += net;

        const empName = padEnd(currentName || `Worker ${finalEmployeeLines.length + 1}`, 140);
        
        finalEmployeeLines.push([
          formatAmount(net, 13),
          padEnd(generateValidIban(id), 32),
          empName,
          padEnd(company.bankCode || 'RJHI', 140),
          padEnd('Payroll', 140),
          padEnd('', 6),
          formatAmount(basic, 10),
          padEnd('0000000,00', 13),
          padEnd('0000000000,00', 13),
          padEnd('0000000,00', 13),
          padEnd(id, 10),
          padEnd(id, 16),
          padEnd('Success', 8),
          company.date
        ].join('\t'));
      }
      currentName = '';
    }
  }

  if (finalEmployeeLines.length === 0) return { error: 'لم يتم العثور على أرقام هويات صحيحة (10 أرقام).' };

  let finalHeader = '';
  if (isWpsFormat && headerLineStr) {
    const hCols = headerLineStr.split('\t');
    if (hCols.length >= 6) {
      hCols[5] = formatAmount(totalAmount, hCols[5].length > 3 ? hCols[5].length - 3 : 13);
    }
    if (hCols.length >= 10) {
      hCols[1] = padEnd(company.companyId || hCols[1].trim(), hCols[1].length >= 10 ? hCols[1].length : 10);
      hCols[2] = padEnd((company.companyIban || hCols[2].trim()).replace(/\s/g, '').toUpperCase(), hCols[2].length >= 24 ? hCols[2].length : 24);
      hCols[9] = padEnd(unifiedNumber, hCols[9].length > 3 ? hCols[9].length : 17);
      if (hCols[7]) {
         const oldUnified = headerLineStr.split('\t')[9].trim();
         if (oldUnified && hCols[7].includes(oldUnified)) {
             hCols[7] = hCols[7].replace(oldUnified, unifiedNumber);
         }
      }
    }
    finalHeader = hCols.join('\t');
  } else {
    const cleanCompanyIban = (company.companyIban || '').replace(/\s/g, '').toUpperCase();
    if (!cleanCompanyIban.startsWith('SA') || cleanCompanyIban.length !== 24) {
      return { error: 'يجب أن يبدأ آيبان الشركة بـ SA ويتكون من 24 خانة.' };
    }
    finalHeader = [
      (company.bankCode || 'RJHI').trim(),
      padEnd(company.companyId, 10),
      padEnd(cleanCompanyIban, 24),
      'SAR',
      company.date,
      formatAmount(totalAmount, 13),
      company.date,
      padEnd(batchReference, 14),
      padEnd('P000', 6),
      padEnd(unifiedNumber, 17)
    ].join('\t');
  }

  const finalContent = [finalHeader, ...finalEmployeeLines, '-'].join('\r\n') + '\r\n' + DEFAULT_SIGNATURE;
  
  return {
    content: finalContent,
    filename: `${unifiedNumber}.txt`
  };
}

module.exports = { buildFileContent };
