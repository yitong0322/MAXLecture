// The words of the lecture a note or a question is about, where they cannot be seen themselves; they lead to them.
import { isOnPage } from '../../../shared/cardText';
import { t } from '../../../shared/i18n';
import type { ColorFamily, Quote } from '../../../shared/types';
import { goToWords } from '../../store/uncover';
import { Quoted } from '../lecture/Formula';
import { familyVar } from '../shared/colors';

export function QuoteLine({ quote, color }: { quote: Quote; color: ColorFamily }) {
  return (
    <button
      type="button"
      className="mx-quote nodrag"
      style={{ borderColor: familyVar(color, 'mid') }}
      title={isOnPage(quote) ? t('到第 {page} 页的这几个字', { page: quote.page }) : t('到这几个字')}
      onClick={(e) => {
        e.stopPropagation();
        goToWords(quote);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Quoted quote={quote} />
    </button>
  );
}
