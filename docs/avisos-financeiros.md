# Avisos financeiros da empresa

Em **Meu painel → Pagamentos → Avisos por WhatsApp**, ative o envio e escolha o WhatsApp principal ou um número conectado a um Dot Financeiro ativo da empresa. Se o número ficar indisponível, o envio aguarda. Desativar cancela os avisos pendentes.

Para operar pelo painel, cadastre um pagamento com vencimento e um cliente ou lead relacionado. Informe no contato o telefone com código do país. Em **Enviar boleto ou nota**, escolha o pagamento e cole o link HTTPS emitido. Para uma nota, informe também seu identificador. Para dar baixa, edite o pagamento e selecione **Pago**. O atendente confere o estado no painel antes de enviar o lembrete. Uma nota fiscal pode ser enviada depois da baixa.

## Integração com o emissor

Gere a chave em **Avisos por WhatsApp → Conectar emissor de boletos e notas**. No servidor da integração, converta os eventos do emissor para o formato abaixo. Use `POST https://atendadot.com/api/workspace?action=finance-event`, `Content-Type: application/json` e `Authorization: Bearer <chave>`. A substituição da chave invalida a anterior.

| tipo | Campos obrigatórios além de tipo e referencia |
| --- | --- |
| boleto.emitido | telefone, url, vencimento |
| nota.emitida | telefone, url, documento |
| cobranca.vencimento | telefone, vencimento |
| pagamento.confirmado | — |
| cobranca.cancelada | — |

Exemplo de emissão e respectiva baixa:

```json
{"tipo":"boleto.emitido","referencia":"fatura-2027-01-42","telefone":"+5511999990000","url":"https://emissor.example/b/42","vencimento":"2027-01-15"}
```

```json
{"tipo":"pagamento.confirmado","referencia":"fatura-2027-01-42"}
```

Use a mesma referência para o ciclo inteiro de cada cobrança, inclusive para a baixa. Cada parcela deve ter sua própria referência. O boleto agenda um único lembrete às 9h de Brasília no vencimento. Uma baixa recebida antes da emissão também impede o lembrete. Repita a chamada com os mesmos dados após uma falha de conexão ou um HTTP 5xx. O HTTP 409 indica dados conflitantes para o mesmo documento. O resultado `desativado` indica que a empresa ainda não ativou os envios.

Escolha uma origem por cobrança. Para cobranças registradas pelo emissor, envie a baixa pelo mesmo endpoint. Para cobranças do painel, registre o pagamento no painel. Envios sem confirmação do WhatsApp aparecem em **Sem confirmação**; confira a conversa antes de qualquer reenvio manual.
