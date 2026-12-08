---
impacto: nada_mudou
secao: corrigido
titulo: O WhatsApp volta a conectar quando o gateway estava recusado por versão velha
---

O WhatsApp passou a recusar o gateway quando a versão do WhatsApp Web embutida nele ficava para trás, e a conversa parava com falha de conexão. A atualização troca a imagem oficial antiga do WhatsApp pela revisão pinada desta versão. Na subida, o contêiner busca a revisão viva do WhatsApp Web e só a usa se for mais nova que a que já vem na imagem. Quem escolheu outra imagem, Plus ou um endereço próprio, não é alterado. As sessões pareadas continuam no volume; o contêiner do WhatsApp é recriado pela própria atualização.
