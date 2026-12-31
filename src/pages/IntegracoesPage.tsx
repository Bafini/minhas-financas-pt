import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useActiveProfile } from '@/contexts/ActiveProfileContext';
import { supabase } from '@/integrations/supabase/client';
import { fetchCategories } from '@/lib/queries';
import { parseDateByFormat, toISODate, formatDate, DateFormatType } from '@/lib/formatters';
import { useDateFormat } from '@/contexts/DateFormatContext';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import Papa from 'papaparse';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { Upload, Download, FileText, AlertTriangle, CheckCircle2, Loader2, Settings2, ShieldCheck } from 'lucide-react';
import BankImportTab from '@/components/integracoes/BankImportTab';
import CategorizationRulesTab from '@/components/integracoes/CategorizationRulesTab';
import BackupTab from '@/components/integracoes/backup/BackupTab';
import { cn } from '@/lib/utils';
import { MacroGroup } from '@/lib/calculations';
import { SEED_CATEGORIES } from '@/lib/seeds';
import { fetchEngineMode, fetchImportRules, findMatchingRule, ImportRule } from '@/lib/importRules';

/* ── Import types ── */
interface ParsedRow {
  rowNum: number;
  data: string;
  categoria: string;
  subcategoria: string;
  valor: string;
  notas: string;
  parsedDate: string | null;
  parsedAmount: number | null;
  error: string | null;
  isDuplicate: boolean;
  macroGroup: MacroGroup;
}

function determineMacroGroup(categoryName: string): MacroGroup {
  const cat = SEED_CATEGORIES.find(c => c.name.toLowerCase() === categoryName.toLowerCase());
  if (cat) return cat.group_type;
  if (categoryName.toLowerCase() === 'rendimentos') return 'Rendimentos';
  if (categoryName.toLowerCase() === 'investimentos') return 'Investimentos';
  return 'Despesas';
}

/* ── Export component ── */
const ExportTab: React.FC<{ userId: string; dateFormat: DateFormatType }> = ({ userId, dateFormat }) => {
  const [exporting, setExporting] = useState(false);
  const [macroFilter, setMacroFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: currentYear - 2020 }, (_, i) => 2021 + i);

  const handleExport = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllRows((sb) => {
        let q = sb
          .from('transactions')
          .select('date, amount, notes, macro_group, categories(name), subcategories(name)')
          .eq('user_id', userId)
          .order('date', { ascending: true });

        if (macroFilter !== 'all') {
          q = q.eq('macro_group', macroFilter as MacroGroup);
        }
        if (yearFilter !== 'all') {
          const y = parseInt(yearFilter);
          q = q.gte('date', `${y}-01-01`).lte('date', `${y}-12-31`);
        }
        return q;
      });

      if (!rows || rows.length === 0) {
        toast.error('Sem dados para exportar');
        setExporting(false);
        return;
      }

      const csvData = rows.map((row: any) => ({
        data: formatDate(row.date, dateFormat),
        categoria: row.categories?.name || '',
        subcategoria: row.subcategories?.name || '',
        valor: String(row.amount).replace('.', ','),
        notas: row.notes || '',
      }));

      const csv = Papa.unparse(csvData, { delimiter: ',', header: true });
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const suffix = macroFilter !== 'all' ? `_${macroFilter}` : '';
      const yearSuffix = yearFilter !== 'all' ? `_${yearFilter}` : '';
      a.download = `financas${suffix}${yearSuffix}_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${rows.length} movimentos exportados`);
    } catch {
      toast.error('Erro ao exportar');
    }
    setExporting(false);
  };

  return (
    <Card className="glass-surface">
      <CardHeader>
        <CardTitle className="text-base">Exportar Dados</CardTitle>
        <CardDescription>Exporta as transações em formato CSV (data,categoria,subcategoria,valor,notas)</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Grupo</Label>
            <Select value={macroFilter} onValueChange={setMacroFilter}>
              <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="Rendimentos">Rendimentos</SelectItem>
                <SelectItem value="Despesas">Despesas</SelectItem>
                <SelectItem value="Investimentos">Investimentos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Ano</Label>
            <Select value={yearFilter} onValueChange={setYearFilter}>
              <SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {years.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <Button onClick={handleExport} disabled={exporting} className="w-full">
          {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          {exporting ? 'A exportar...' : 'Exportar CSV'}
        </Button>
      </CardContent>
    </Card>
  );
};

/* ── Import component (kept from original) ── */
const ImportTab: React.FC<{ userId: string; dateFormat: DateFormatType }> = ({ userId, dateFormat }) => {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [step, setStep] = useState<'upload' | 'preview' | 'importing' | 'done'>('upload');
  const [ignoreDuplicates, setIgnoreDuplicates] = useState(true);
  const [importResult, setImportResult] = useState<{ imported: number; duplicates: number; errors: number } | null>(null);
  const [importProgress, setImportProgress] = useState(0);
  const [importTotal, setImportTotal] = useState(0);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setFile(f);
  };

  const handleParse = useCallback(async () => {
    if (!file) return;
    const text = await file.text();
    const result = Papa.parse(text, { header: true, skipEmptyLines: true });
    if (result.errors.length > 0) { toast.error('Erro ao ler CSV: ' + result.errors[0].message); return; }

    const requiredCols = ['data', 'categoria', 'subcategoria', 'valor', 'notas'];
    const headers = result.meta.fields || [];
    const missing = requiredCols.filter(c => !headers.includes(c));
    if (missing.length > 0) { toast.error(`Colunas em falta: ${missing.join(', ')}`); return; }

    const parsed: ParsedRow[] = (result.data as any[]).map((row, idx) => {
      const date = parseDateByFormat(row.data, dateFormat);
      const amount = parseFloat(String(row.valor).replace(',', '.').replace(/[^\d.\-]/g, ''));
      let error: string | null = null;
      if (!date) error = 'Data inválida';
      else if (isNaN(amount)) error = 'Valor inválido';
      return {
        rowNum: idx + 1, data: row.data, categoria: row.categoria?.trim() || '', subcategoria: row.subcategoria?.trim() || '',
        valor: row.valor, notas: row.notas?.trim() || '', parsedDate: date ? toISODate(date) : null,
        parsedAmount: isNaN(amount) ? null : amount, error, isDuplicate: false,
        macroGroup: determineMacroGroup(row.categoria?.trim() || ''),
      };
    });

    const validRows = parsed.filter(r => !r.error);
    if (validRows.length > 0) {
      const existing = await fetchAllRows((sb) =>
        sb.from('transactions').select('date, amount, notes').eq('user_id', userId).order('id')
      );
      if (existing) {
        const existingSet = new Set(existing.map((e: any) => `${e.date}|${e.amount}|${e.notes || ''}`));
        validRows.forEach(row => {
          if (existingSet.has(`${row.parsedDate}|${row.parsedAmount}|${row.notas}`)) row.isDuplicate = true;
        });
      }
    }
    setRows(parsed);
    setStep('preview');
  }, [file, userId, dateFormat]);

  const handleImport = async () => {
    setStep('importing');
    const { data: importRecord, error: importError } = await supabase
      .from('imports').insert({ user_id: userId, filename: file?.name || 'import.csv', total_rows: rows.length, status: 'processing' })
      .select().single();
    if (importError || !importRecord) { toast.error('Erro ao criar registo de importação'); setStep('preview'); return; }

    const cats = await fetchCategories(userId);
    // Rows without a category in the file go through the same rule engine as every other entry path.
    let engineRules: ImportRule[] = [];
    try {
      if ((await fetchEngineMode(userId)) === 'unified') engineRules = await fetchImportRules(userId);
    } catch { engineRules = []; }
    const toImport = rows.filter(r => !r.error && !(r.isDuplicate && ignoreDuplicates));
    setImportTotal(toImport.length); setImportProgress(0);
    let imported = 0;
    let duplicates = rows.filter(r => r.isDuplicate && ignoreDuplicates).length;
    let errors = rows.filter(r => r.error).length;

    for (let i = 0; i < toImport.length; i++) {
      const row = toImport[i];
      let categoryId: string | null = null;
      let subcategoryId: string | null = null;

      if (row.categoria) {
        let cat = cats?.find(c => c.name.toLowerCase() === row.categoria.toLowerCase());
        if (!cat) {
          const { data: newCat } = await supabase.from('categories').insert({ user_id: userId, name: row.categoria, group_type: row.macroGroup }).select().single();
          if (newCat) { cat = { ...newCat, subcategories: [] }; cats?.push(cat); }
        }
        if (cat) {
          categoryId = cat.id;
          if (row.subcategoria) {
            let subcat = cat.subcategories?.find((s: any) => s.name.toLowerCase() === row.subcategoria.toLowerCase());
            if (!subcat) {
              const { data: newSub } = await supabase.from('subcategories').insert({ category_id: cat.id, user_id: userId, name: row.subcategoria }).select().single();
              if (newSub) { subcat = newSub; cat.subcategories?.push(subcat); }
            }
            if (subcat) subcategoryId = subcat.id;
          }
        }
      }

      let macroGroup = row.macroGroup;
      let ruleId: string | null = null;
      if (!row.categoria && row.notas && engineRules.length > 0) {
        const abs = Math.abs(row.parsedAmount!);
        const match = findMatchingRule({
          date: row.parsedDate!, description: row.notas, bankSource: 'manual', externalRef: row.notas,
          amount: row.macroGroup === 'Rendimentos' ? abs : -abs,
        }, engineRules);
        if (match && match.rule.rule_type === 'categorize' && match.rule.category_id) {
          categoryId = match.rule.category_id;
          subcategoryId = match.rule.subcategory_id;
          macroGroup = match.rule.macro_group || macroGroup;
          ruleId = match.rule.id;
        }
      }

      const { error } = await supabase.from('transactions').insert({
        user_id: userId, date: row.parsedDate!, amount: row.parsedAmount!, notes: row.notas || null,
        category_id: categoryId, subcategory_id: subcategoryId, macro_group: macroGroup,
        import_id: importRecord.id, is_duplicate: row.isDuplicate,
        original_description: row.notas || null, ingestion_source: 'csv_import',
        ...(ruleId ? { categorization_method: 'rule', categorized_by_rule_id: ruleId, categorized_at: new Date().toISOString() } : {}),
      });
      if (error) errors++; else imported++;
      setImportProgress(i + 1);
    }

    await supabase.from('imports').update({ imported_rows: imported, duplicate_rows: duplicates, error_rows: errors, status: 'completed' }).eq('id', importRecord.id);
    setImportResult({ imported, duplicates, errors });
    setStep('done');
    toast.success(`Importação concluída: ${imported} movimentos importados`);
  };

  const duplicateCount = rows.filter(r => r.isDuplicate).length;
  const errorCount = rows.filter(r => r.error).length;
  const validCount = rows.filter(r => !r.error && !(r.isDuplicate && ignoreDuplicates)).length;
  const progressPercent = importTotal > 0 ? Math.round((importProgress / importTotal) * 100) : 0;

  return (
    <>
      {step === 'upload' && (
        <Card className="glass-surface">
          <CardHeader>
            <CardTitle className="text-base">Carregar Ficheiro</CardTitle>
            <CardDescription>Formato: data,categoria,subcategoria,valor,notas</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center gap-3 rounded-lg border-2 border-dashed border-border p-8 transition-colors hover:border-primary/50">
              <Upload className="h-8 w-8 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{file ? file.name : 'Clique para selecionar ou arraste o ficheiro CSV'}</span>
              <input type="file" accept=".csv" onChange={handleFileChange} className="hidden" />
            </label>
            {file && (
              <Button onClick={handleParse} className="w-full">
                <FileText className="mr-2 h-4 w-4" />Analisar Ficheiro
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {step === 'preview' && (
        <>
          <div className="flex flex-wrap items-center gap-4">
            <Badge variant="secondary">{rows.length} linhas</Badge>
            <Badge className="bg-income-muted text-income border-0">{validCount} válidas</Badge>
            {duplicateCount > 0 && <Badge className="bg-warning-muted text-warning border-0"><AlertTriangle className="mr-1 h-3 w-3" />{duplicateCount} duplicados</Badge>}
            {errorCount > 0 && <Badge variant="destructive">{errorCount} erros</Badge>}
            <div className="ml-auto flex items-center gap-2">
              <Switch checked={ignoreDuplicates} onCheckedChange={setIgnoreDuplicates} id="ignore-dup" />
              <Label htmlFor="ignore-dup" className="text-sm">Ignorar duplicados</Label>
            </div>
          </div>
          <Card className="glass-surface overflow-hidden">
            <div className="max-h-[500px] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[50px]">#</TableHead>
                    <TableHead>Data</TableHead><TableHead>Categoria</TableHead><TableHead>Subcategoria</TableHead>
                    <TableHead className="text-right">Valor</TableHead><TableHead>Notas</TableHead><TableHead>Estado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(row => (
                    <TableRow key={row.rowNum} className={cn(row.error && 'bg-destructive/5', row.isDuplicate && !row.error && 'bg-warning-muted')}>
                      <TableCell className="text-xs text-muted-foreground">{row.rowNum}</TableCell>
                      <TableCell className="tabular-nums text-sm">{row.data}</TableCell>
                      <TableCell className="text-sm">{row.categoria}</TableCell>
                      <TableCell className="text-sm">{row.subcategoria}</TableCell>
                      <TableCell className="text-right tabular-nums text-sm">{row.valor}</TableCell>
                      <TableCell className="max-w-[150px] truncate text-sm">{row.notas}</TableCell>
                      <TableCell>
                        {row.error ? <Badge variant="destructive" className="text-xs">{row.error}</Badge>
                          : row.isDuplicate ? <Badge className="bg-warning-muted text-warning border-0 text-xs">Duplicado</Badge>
                          : <Badge className="bg-income-muted text-income border-0 text-xs">OK</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>
          <div className="flex gap-3">
            <Button onClick={handleImport} disabled={validCount === 0}><CheckCircle2 className="mr-2 h-4 w-4" />Importar {validCount} movimentos</Button>
            <Button variant="outline" onClick={() => { setStep('upload'); setFile(null); setRows([]); }}>Cancelar</Button>
          </div>
        </>
      )}

      {step === 'importing' && (
        <Card className="glass-surface">
          <CardContent className="space-y-4 py-12">
            <div className="flex items-center justify-center gap-3">
              <Loader2 className="h-6 w-6 animate-spin text-primary" /><span className="text-muted-foreground">A importar movimentos...</span>
            </div>
            <div className="mx-auto max-w-md space-y-2">
              <Progress value={progressPercent} className="h-3" />
              <p className="text-center text-sm tabular-nums text-muted-foreground">{importProgress} / {importTotal} ({progressPercent}%)</p>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 'done' && importResult && (
        <Card className="glass-surface">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-income" />Importação Concluída</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm">{importResult.imported} movimentos importados</p>
            {importResult.duplicates > 0 && <p className="text-sm text-muted-foreground">{importResult.duplicates} duplicados ignorados</p>}
            {importResult.errors > 0 && <p className="text-sm text-destructive">{importResult.errors} erros</p>}
            <Button className="mt-4" onClick={() => { setStep('upload'); setFile(null); setRows([]); setImportResult(null); }}>Nova Importação</Button>
          </CardContent>
        </Card>
      )}
    </>
  );
};

/* ── Main page ── */
const IntegracoesPage: React.FC = () => {
  const { user } = useAuth();
  const { activeUserId, canWrite } = useActiveProfile();
  const { dateFormat } = useDateFormat();

  if (!user) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Integrações</h1>
        <p className="text-sm text-muted-foreground">Importar e exportar transações em formato CSV</p>
      </div>

      <Tabs defaultValue={canWrite ? "bank" : "export"} className="space-y-4">
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          {canWrite && <>
            <TabsTrigger value="bank"><Upload className="mr-2 h-4 w-4" />Importar Banco</TabsTrigger>
            <TabsTrigger value="rules"><Settings2 className="mr-2 h-4 w-4" />Regras de Categorização</TabsTrigger>
            <TabsTrigger value="legacy"><FileText className="mr-2 h-4 w-4" />Importar (genérico)</TabsTrigger>
          </>}
          <TabsTrigger value="export"><Download className="mr-2 h-4 w-4" />Exportar</TabsTrigger>
          <TabsTrigger value="backup"><ShieldCheck className="mr-2 h-4 w-4" />Cópias de Segurança</TabsTrigger>
        </TabsList>
        {canWrite && <>
          <TabsContent value="bank" className="space-y-4">
            <BankImportTab userId={activeUserId} />
          </TabsContent>
          <TabsContent value="rules" className="space-y-4">
            <CategorizationRulesTab userId={activeUserId} />
          </TabsContent>
          <TabsContent value="legacy" className="space-y-4">
            <ImportTab userId={activeUserId} dateFormat={dateFormat} />
          </TabsContent>
        </>}
        <TabsContent value="export" className="space-y-4">
          <ExportTab userId={activeUserId} dateFormat={dateFormat} />
        </TabsContent>
        <TabsContent value="backup" className="space-y-4">
          <BackupTab />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default IntegracoesPage;
