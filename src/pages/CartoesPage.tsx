import React, { useEffect, useState, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useActiveProfile } from '@/contexts/ActiveProfileContext';
import { supabase } from '@/integrations/supabase/client';
import { fetchCategories } from '@/lib/queries';
import { formatCurrency } from '@/lib/formatters';
import { FuelCard, fetchFuelCards, getFuelCardMonthlySummary } from '@/lib/fuelCardHelpers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, CreditCard, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';

const CARD_TYPES = [
  { value: 'combustivel', label: 'Combustível' },
  { value: 'oferta', label: 'Oferta' },
  { value: 'outro', label: 'Outro' },
];

const LIMIT_TYPES = [
  { value: 'monthly', label: 'Mensal (recorrente)' },
  { value: 'one_time', label: 'Único (uma vez)' },
];

const CartoesPage: React.FC = () => {
  const { user } = useAuth();
  const { activeUserId, canWrite } = useActiveProfile();
  const [cards, setCards] = useState<FuelCard[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editCard, setEditCard] = useState<FuelCard | null>(null);
  const [summaries, setSummaries] = useState<any[]>([]);

  // Form state
  const [formName, setFormName] = useState('');
  const [formType, setFormType] = useState('combustivel');
  const [formLimitType, setFormLimitType] = useState<'monthly' | 'one_time'>('monthly');
  const [formLimit, setFormLimit] = useState('');
  const [formSubcategoryId, setFormSubcategoryId] = useState('');
  const [formFrom, setFormFrom] = useState(new Date().toISOString().split('T')[0]);
  const [formTo, setFormTo] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [formExpenseSubcatIds, setFormExpenseSubcatIds] = useState<string[]>([]);

  const now = new Date();
  const [summaryMonth, setSummaryMonth] = useState(now.getMonth() + 1);
  const [summaryYear, setSummaryYear] = useState(now.getFullYear());

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [cardsData, cats, summ] = await Promise.all([
        fetchFuelCards(activeUserId),
        fetchCategories(activeUserId),
        getFuelCardMonthlySummary(activeUserId, summaryYear, summaryMonth),
      ]);
      setCards(cardsData);
      setCategories(cats || []);
      setSummaries(summ);
    } catch (err: any) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [user, activeUserId, summaryYear, summaryMonth]);

  useEffect(() => { loadData(); }, [loadData]);

  const incomeSubcategories = categories
    .filter(c => c.group_type === 'Rendimentos')
    .flatMap(c => (c.subcategories || []).map((s: any) => ({
      ...s,
      categoryName: c.name,
    })));

  const expenseSubcategories = categories
    .filter(c => c.group_type === 'Despesas')
    .flatMap(c => (c.subcategories || []).map((s: any) => ({
      ...s,
      categoryName: c.name,
    })))
    .sort((a: any, b: any) =>
      a.categoryName.localeCompare(b.categoryName, 'pt') || a.name.localeCompare(b.name, 'pt')
    );

  const openNew = () => {
    setEditCard(null);
    setFormName('');
    setFormType('combustivel');
    setFormLimitType('monthly');
    setFormLimit('');
    setFormSubcategoryId('');
    setFormFrom(new Date().toISOString().split('T')[0]);
    setFormTo('');
    setFormActive(true);
    setFormExpenseSubcatIds([]);
    setDialogOpen(true);
  };

  const openEdit = (card: FuelCard) => {
    setEditCard(card);
    setFormName(card.card_name);
    setFormType(card.card_type || 'combustivel');
    setFormLimitType(card.limit_type || 'monthly');
    setFormLimit(String(card.monthly_limit));
    setFormSubcategoryId(card.income_subcategory_id || '');
    setFormFrom(card.effective_from);
    setFormTo(card.effective_to || '');
    setFormActive(card.is_active);
    setFormExpenseSubcatIds(card.expense_subcategory_ids || []);
    setDialogOpen(true);
  };

  const toggleExpenseSubcat = (id: string) => {
    setFormExpenseSubcatIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    if (!canWrite) return;
    if (!user || !formName || !formLimit) return;
    const payload = {
      user_id: activeUserId,
      card_name: formName,
      card_type: formType,
      limit_type: formLimitType,
      monthly_limit: parseFloat(formLimit),
      income_subcategory_id: formSubcategoryId || null,
      effective_from: formFrom,
      effective_to: formTo || null,
      is_active: formActive,
    };

    try {
      let cardId: string;
      if (editCard) {
        const { error } = await supabase.from('fuel_cards').update(payload).eq('id', editCard.id);
        if (error) throw error;
        cardId = editCard.id;
        toast.success('Cartão atualizado');
      } else {
        const { data, error } = await supabase.from('fuel_cards').insert(payload).select('id').single();
        if (error) throw error;
        cardId = data.id;
        toast.success('Cartão criado');
      }

      // Sync expense subcategory mappings
      await supabase.from('card_expense_subcategories').delete().eq('card_id', cardId);
      if (formExpenseSubcatIds.length > 0) {
        const rows = formExpenseSubcatIds.map(sid => ({
          card_id: cardId,
          subcategory_id: sid,
          user_id: activeUserId,
        }));
        const { error: mapErr } = await supabase.from('card_expense_subcategories').insert(rows);
        if (mapErr) throw mapErr;
      }

      setDialogOpen(false);
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canWrite) return;
    if (!confirm('Eliminar este cartão?')) return;
    const { error } = await supabase.from('fuel_cards').delete().eq('id', id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success('Cartão eliminado');
      loadData();
    }
  };

  const cardTypeLabel = (type: string) => CARD_TYPES.find(t => t.value === type)?.label || type;

  const monthNames = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cartões</h1>
          <p className="text-sm text-muted-foreground">Gestão de cartões e plafonds mensais</p>
        </div>
        {canWrite && (
          <Button onClick={openNew}>
            <Plus className="mr-2 h-4 w-4" />
            Novo Cartão
          </Button>
        )}
      </div>

      {/* Monthly Summary */}
      <Card className="glass-surface">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5" />
              Resumo Mensal
            </CardTitle>
            <div className="flex gap-2">
              <Select value={String(summaryMonth)} onValueChange={v => setSummaryMonth(Number(v))}>
                <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {monthNames.map((m, i) => (
                    <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(summaryYear)} onValueChange={v => setSummaryYear(Number(v))}>
                <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 6 }, (_, i) => 2021 + i).map(y => (
                    <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {summaries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem cartões configurados</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {summaries.map(s => {
                const pct = s.monthlyLimit > 0 ? Math.min(100, (s.totalSpent / s.monthlyLimit) * 100) : 0;
                return (
                  <Card key={s.card.id} className="border">
                    <CardContent className="pt-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <CreditCard className="h-4 w-4 text-muted-foreground" />
                          <span className="font-medium text-sm">{s.card.card_name}</span>
                        </div>
                        <div className="flex gap-1">
                          <Badge variant="outline" className="text-xs">{cardTypeLabel(s.card.card_type)}</Badge>
                          <Badge variant="outline" className="text-xs">{s.card.limit_type === 'one_time' ? 'Único' : 'Mensal'}</Badge>
                          {!s.card.is_active && (
                            <Badge variant="secondary" className="text-xs">Inativo</Badge>
                          )}
                        </div>
                      </div>
                      <Progress value={pct} className="h-2" />
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div>
                          <p className="text-muted-foreground text-xs">Plafond</p>
                          <p className="financial-value font-medium">{formatCurrency(s.monthlyLimit)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground text-xs">Gasto</p>
                          <p className="financial-value font-medium">{formatCurrency(s.totalSpent)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground text-xs">Rendimento</p>
                          <p className="financial-value font-medium text-income">{formatCurrency(s.recognized)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground text-xs">Disponível</p>
                          {s.isExhausted ? (
                            <Badge variant="destructive" className="text-xs mt-1">Esgotado</Badge>
                          ) : (
                            <p className={cn("financial-value font-medium", s.remaining > 0 ? "text-income" : "text-muted-foreground")}>
                              {formatCurrency(s.remaining)}
                            </p>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Cards List */}
      <Card className="glass-surface">
        <CardHeader>
          <CardTitle>Cartões Configurados</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">A carregar...</p>
          ) : cards.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum cartão configurado.</p>
          ) : (
            <div className="space-y-3">
              {cards.map(card => {
                const expSubNames = (card.expense_subcategory_ids || []).map(id => {
                  for (const cat of categories) {
                    const sub = (cat.subcategories || []).find((s: any) => s.id === id);
                    if (sub) return sub.name;
                  }
                  return '?';
                });
                return (
                  <div key={card.id} className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <CreditCard className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{card.card_name}</span>
                        <Badge variant="outline" className="text-xs">{cardTypeLabel(card.card_type)}</Badge>
                        <Badge variant="outline" className="text-xs">{card.limit_type === 'one_time' ? 'Único' : 'Mensal'}</Badge>
                        {!card.is_active && <Badge variant="secondary" className="text-xs">Inativo</Badge>}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        <span>Plafond: {formatCurrency(Number(card.monthly_limit))}</span>
                        <span>Rendimento: {card.subcategories?.name || '—'}</span>
                        <span>Desde: {card.effective_from}</span>
                        {card.effective_to && <span>Até: {card.effective_to}</span>}
                      </div>
                      {expSubNames.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-xs text-muted-foreground">Despesas:</span>
                          {expSubNames.map((name, i) => (
                            <Badge key={i} variant="secondary" className="text-xs">{name}</Badge>
                          ))}
                        </div>
                      )}
                    </div>
                    {canWrite && (
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEdit(card)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="text-destructive" onClick={() => handleDelete(card.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Dialog */}
      <Dialog open={canWrite && dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editCard ? 'Editar Cartão' : 'Novo Cartão'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label>Nome do Cartão</Label>
              <Input value={formName} onChange={e => setFormName(e.target.value)} placeholder="Ex: Cartão X" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Tipo</Label>
                <Select value={formType} onValueChange={setFormType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CARD_TYPES.map(t => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Tipo de Plafond</Label>
                <Select value={formLimitType} onValueChange={(v: 'monthly' | 'one_time') => setFormLimitType(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LIMIT_TYPES.map(t => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Plafond (€)</Label>
              <Input type="number" step="0.01" value={formLimit} onChange={e => setFormLimit(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Subcategorias de Despesa Associadas</Label>
              <p className="text-xs text-muted-foreground">Selecione em que despesas este cartão pode ser utilizado</p>
              <div className="max-h-48 overflow-y-auto border rounded-md p-3 space-y-2">
                {expenseSubcategories.map((s: any) => (
                  <div key={s.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`exp-${s.id}`}
                      checked={formExpenseSubcatIds.includes(s.id)}
                      onCheckedChange={() => toggleExpenseSubcat(s.id)}
                    />
                    <label htmlFor={`exp-${s.id}`} className="text-sm cursor-pointer">
                      {s.categoryName} › {s.name}
                    </label>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label>Subcategoria de Rendimento</Label>
              <Select value={formSubcategoryId} onValueChange={setFormSubcategoryId}>
                <SelectTrigger><SelectValue placeholder="Selecionar..." /></SelectTrigger>
                <SelectContent>
                  {incomeSubcategories.map((s: any) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.categoryName} › {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Data Início</Label>
                <Input type="date" value={formFrom} onChange={e => setFormFrom(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Data Fim (opcional)</Label>
                <Input type="date" value={formTo} onChange={e => setFormTo(e.target.value)} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={formActive} onCheckedChange={setFormActive} />
              <Label>Ativo</Label>
            </div>
            <div className="flex gap-2 pt-2">
              <Button onClick={handleSave} className="flex-1">Guardar</Button>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CartoesPage;
