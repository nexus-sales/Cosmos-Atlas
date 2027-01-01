function validChecksum(line: string): boolean {
    if (line.length < 69) return false;
    let sum = 0;
    for (let i = 0; i < 68; i++) {
        const ch = line[i];
        if (ch >= '0' && ch <= '9') sum += Number(ch);
        else if (ch === '-') sum += 1;
    }
    return (sum % 10) === Number(line[68]);
}

export function limitTleCatalog(text: string, maxSatellites = 1200) {
    const lines = text.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
    const output: string[] = [];
    for (let index = 0; index + 2 < lines.length && output.length < maxSatellites * 3; index += 3) {
        const l1 = lines[index + 1];
        const l2 = lines[index + 2];
        if (!l1.startsWith('1 ') || !l2.startsWith('2 ')) continue;
        // Validar checksum si la línea tiene los 69 caracteres estándar NORAD
        if (l1.length >= 69 && !validChecksum(l1)) continue;
        if (l2.length >= 69 && !validChecksum(l2)) continue;
        output.push(lines[index], l1, l2);
    }
    if (output.length < 6) throw new Error('Response does not contain valid 3-line TLE records');
    return `${output.join('\n')}\n`;
}
