import {
  IonContent,
  IonPage,
  IonSearchbar,
  IonGrid,
  useIonViewWillLeave,
  IonSkeletonText,
} from '@ionic/react';

import styles from './Search.module.css';
import { useState } from 'react';

import LoadSpinner from '../components/LoadSpinner';
import BookSwiper from '../components/BookSwiper';

import { useQuery } from '@tanstack/react-query';
import fetchTrendingBooksRecommendation from '../queryOptions/homeQueries';
import { fetchSuggestedBooks } from '../queryOptions/searchPageQueries';

import useAuthStore from '../store/useAuthStore';

import ErrorDisplay from '../components/ErrorDisplay';

import { useHistory } from 'react-router';

import LoadCard from '../components/LoadCard';

const availableNYTLists: Array<{ name: string; encoded: string }> = [
  {
    name: 'Combined Print & E-Book Fiction',
    encoded: 'combined-print-and-e-book-fiction',
  },
  {
    name: 'Combined Print & E-Book Nonfiction',
    encoded: 'combined-print-and-e-book-nonfiction',
  },
  {
    name: 'Paperback Trade Fiction',
    encoded: 'trade-fiction-paperback',
  },
  {
    name: 'Advice, How-To & Miscellaneous',
    encoded: 'advice-how-to-and-miscellaneous',
  },
  {
    name: 'Children’s Middle Grade Hardcover',
    encoded: 'childrens-middle-grade-hardcover',
  },
  {
    name: 'Children’s Picture Books',
    encoded: 'picture-books',
  },
  {
    name: 'Children’s & Young Adult Series',
    encoded: 'series-books',
  },
  {
    name: 'Young Adult Hardcover',
    encoded: 'young-adult-hardcover',
  },
  {
    name: 'Business',
    encoded: 'business-books',
  },
  {
    name: 'Graphic Books and Manga',
    encoded: 'graphic-books-and-manga',
  },
];

const availableSearchFilters: Array<string> = [
  'All',
  'Title',
  'Author',
  'Category',
];

const defaultTrendingListIndex = 0;
const defaultSearchIndex = 0;

const Search: React.FC = () => {
  const history = useHistory();
  const userID = useAuthStore((state) => state.userID);

  const [selectedList, setSelectedList] = useState(
    availableNYTLists[defaultTrendingListIndex],
  );

  const [selectedSearchFilter, setSelectedSearchFilter] = useState<string>(
    availableSearchFilters[defaultSearchIndex],
  );

  const [searchText, setSearchText] = useState<string>('');

  useIonViewWillLeave(() => {
    setSearchText('');
    setSelectedList(availableNYTLists[defaultTrendingListIndex]);
    setSelectedSearchFilter(availableSearchFilters[defaultSearchIndex]);
  });

  const handleSearch = async (filter?: string) => {
    if (searchText.trim().length > 0) {
      history.push('/app/search/results', {
        type: filter ? filter : selectedSearchFilter,
        query: searchText,
      });
    }
  };

  const trendingListBookQuery = useQuery({
    queryKey: ['trendingListBooks', userID, selectedList.name],
    queryFn: () =>
      fetchTrendingBooksRecommendation(undefined, selectedList.encoded),
    enabled: selectedList.name !== '' && selectedList.encoded !== '',
  });

  const suggestedBooksQuery = useQuery({
    queryKey: ['suggestedBooks', userID],
    queryFn: () => fetchSuggestedBooks(),
  });

  return (
    <IonPage>
      <IonContent fullscreen>
        <div className={styles.searchTopSection}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSearch();
            }}
          >
            <IonSearchbar
              animated={true}
              placeholder="Search"
              showCancelButton="focus"
              enterkeyhint="search"
              value={searchText}
              onIonInput={(e) => {
                setSearchText(e.detail.value ?? '');
              }}
            ></IonSearchbar>
          </form>
          <div className={styles.chipsContainer}>
            <>
              <span className={styles.filtersLabel}>Filters:</span>
              {availableSearchFilters.map((filter: string) => {
                const isSelected = selectedSearchFilter === filter;
                return (
                  <button
                    key={filter}
                    className={`${styles.chip} ${
                      isSelected ? styles.chipActive : ''
                    }`}
                    onClick={() => {
                      setSelectedSearchFilter(filter);
                    }}
                  >
                    {filter}
                  </button>
                );
              })}
            </>
          </div>
        </div>

        <IonGrid className="ion-no-padding">
          {(suggestedBooksQuery.isLoading ||
            Boolean(suggestedBooksQuery.data?.title)) && (
            <div className={styles.sectionContainer}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionEyebrow}>Because you liked</span>
                <h2 className={styles.sectionTitle}>
                  {suggestedBooksQuery.isSuccess ? (
                    `${suggestedBooksQuery.data.title}`
                  ) : (
                    <IonSkeletonText animated={true}></IonSkeletonText>
                  )}
                </h2>
              </div>
              {suggestedBooksQuery.isLoading ? (
                <LoadCard />
              ) : suggestedBooksQuery.isSuccess &&
                suggestedBooksQuery.data &&
                Object.keys(suggestedBooksQuery.data).length > 0 &&
                suggestedBooksQuery.data.suggestedBooks.length > 0 ? (
                <BookSwiper books={suggestedBooksQuery.data.suggestedBooks} />
              ) : (
                suggestedBooksQuery.isError && (
                  <ErrorDisplay
                    title={'Error loading suggested books'}
                    onRetry={() => suggestedBooksQuery.refetch()}
                    compact={true}
                  />
                )
              )}
            </div>
          )}

          <div className={styles.sectionContainer}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>Bestsellers</h2>
            </div>

            <div className={styles.chipsContainer}>
              <>
                {availableNYTLists.map((list) => {
                  const isSelected = selectedList.encoded === list.encoded;
                  return (
                    <button
                      key={list.encoded}
                      className={`${styles.chip} ${
                        isSelected ? styles.chipActive : ''
                      }`}
                      onClick={() => setSelectedList(list)}
                    >
                      {list.name}
                    </button>
                  );
                })}
              </>
            </div>

            {trendingListBookQuery.isLoading ? (
              <LoadCard />
            ) : trendingListBookQuery.isSuccess &&
              trendingListBookQuery.data?.trendingBooksInfo &&
              trendingListBookQuery.data.trendingBooksInfo.length > 0 ? (
              <div>
                {
                  <BookSwiper
                    books={trendingListBookQuery.data.trendingBooksInfo}
                  />
                }
              </div>
            ) : (
              trendingListBookQuery.isError && (
                <ErrorDisplay
                  title={`Error loading trending books from ${selectedList.name}`}
                  onRetry={() => trendingListBookQuery.refetch()}
                  compact={true}
                />
              )
            )}
          </div>
        </IonGrid>
      </IonContent>
    </IonPage>
  );
};

export default Search;
