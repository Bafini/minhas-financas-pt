import React from 'react';
import { EXCLUSIONS, MAX_FILE_BYTES, MAX_ROWS_PER_ENTITY } from '@/lib/backup';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';

const BackupHelp: React.FC = () => (
  <Card>
    <CardHeader><CardTitle className="text-base">Informação e ajuda</CardTitle></CardHeader>
    <CardContent>
      <Accordion type="multiple" className="w-full">
        <AccordionItem value="in">
          <AccordionTrigger>O que é incluído</AccordionTrigger>
          <AccordionContent className="space-y-2 text-sm text-muted-foreground">
            <p><span className="font-medium text-foreground">Cópia completa:</span> todos os movimentos com todos os seus campos, o histórico de importações e as linhas importadas, as datas de atualização dos bancos e toda a configuração.</p>
            <p><span className="font-medium text-foreground">Apenas configuração:</span> categorias e subcategorias (ativas e inativas), regras de categorização, recorrências, cartões e as suas subcategorias, orçamentos, eventos, filtros guardados e as suas preferências (nome, moeda, idioma, formato de data, motor de categorização).</p>
            <p>Só são incluídos os seus próprios dados, nunca os de um parceiro.</p>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="out">
          <AccordionTrigger>O que não é incluído</AccordionTrigger>
          <AccordionContent className="text-sm text-muted-foreground">
            <ul className="list-disc space-y-1 pl-5">{EXCLUSIONS.map(x => <li key={x.item}><span className="text-foreground">{x.item}.</span> {x.reason}</li>)}</ul>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="safe">
          <AccordionTrigger>Como guardar as cópias em segurança</AccordionTrigger>
          <AccordionContent className="space-y-2 text-sm text-muted-foreground">
            <p>Proteja sempre a cópia com uma palavra-passe forte e guarde essa palavra-passe num gestor de palavras-passe. Se a esquecer, a cópia não pode ser recuperada por ninguém.</p>
            <p>Guarde o ficheiro em pelo menos dois locais (por exemplo, um disco externo e um serviço de armazenamento seu). Evite enviá-lo por email ou mensagens.</p>
            <p>A cifra e a decifra são feitas neste dispositivo. Durante um restauro, os registos decifrados são enviados temporariamente para a base de dados de destino, onde são apagados quando o restauro termina e, no máximo, 24 horas depois.</p>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="new">
          <AccordionTrigger>Como restaurar numa instalação nova</AccordionTrigger>
          <AccordionContent className="text-sm text-muted-foreground">
            <ol className="list-decimal space-y-1 pl-5">
              <li>Crie uma conta na nova instalação e inicie sessão.</li>
              <li>Abra Integrações › Cópias de Segurança › Restaurar cópia de segurança.</li>
              <li>Selecione o ficheiro e indique a palavra-passe da cópia.</li>
              <li>Reveja a validação e a pré-visualização e escolha “Restaurar numa conta nova”.</li>
              <li>Confirme. No fim recebe um relatório que pode descarregar.</li>
            </ol>
            <p className="mt-2">A conta de destino pode ter outro utilizador e outro endereço de email: os dados passam a pertencer à conta que restaura.</p>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="limits">
          <AccordionTrigger>Limites e o que esta cópia não substitui</AccordionTrigger>
          <AccordionContent className="space-y-2 text-sm text-muted-foreground">
            <p>Limites suportados: {MAX_ROWS_PER_ENTITY.toLocaleString('pt-PT')} registos por tipo de dados e ficheiros até {Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB. A aplicação avisa antes de os atingir e não cria uma cópia que não consiga restaurar.</p>
            <p>Uma cópia da aplicação guarda os seus dados financeiros e a configuração. Não substitui uma cópia completa da infraestrutura ou da base de dados: contas de utilizador, palavras-passe, registos de auditoria e definições do servidor não fazem parte dela.</p>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </CardContent>
  </Card>
);

export default BackupHelp;
