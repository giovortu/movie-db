import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNfoContent, mergeNfoData } from '../src/nfoParser.js';

test('parseNfoContent parses movie NFO with <uniqueid> and <ratings>', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <movie>
    <title>Inception</title>
    <originaltitle>Inception</originaltitle>
    <year>2010</year>
    <outline>Un ladro entra nei sogni.</outline>
    <uniqueid type="imdb">tt1375666</uniqueid>
    <uniqueid type="tmdb" default="true">27205</uniqueid>
    <ratings>
      <rating name="imdb" max="10"><value>8.8</value></rating>
      <rating name="tmdb" max="10" default="true"><value>8.4</value></rating>
    </ratings>
    <genre>Fantascienza</genre>
    <genre>Azione</genre>
  </movie>`;

  const parsed = parseNfoContent(xml);
  assert.equal(parsed.kind, 'movie');
  assert.equal(parsed.data.title, 'Inception');
  assert.equal(parsed.data.year, 2010);
  assert.equal(parsed.data.imdbId, 'tt1375666');
  assert.equal(parsed.data.tmdbId, '27205');
  assert.equal(parsed.data.rating, 8.4);
  assert.deepEqual(parsed.data.genres, ['Fantascienza', 'Azione']);
});

test('parseNfoContent parses tvshow and episodedetails NFO', () => {
  const showXml = `<tvshow>
    <title>Severance</title>
    <premiered>2022-02-18</premiered>
    <uniqueid type="tmdb">95396</uniqueid>
    <uniqueid type="imdb">tt11280740</uniqueid>
    <plot>Employees undergo surgical separation.</plot>
  </tvshow>`;

  const show = parseNfoContent(showXml);
  assert.equal(show.kind, 'tvshow');
  assert.equal(show.data.title, 'Severance');
  assert.equal(show.data.year, 2022);
  assert.equal(show.data.tmdbId, '95396');
  assert.equal(show.data.imdbId, 'tt11280740');

  const epXml = `<episodedetails>
    <title>Good News About Hell</title>
    <showtitle>Severance</showtitle>
    <season>1</season>
    <episode>1</episode>
    <aired>2022-02-18</aired>
  </episodedetails>`;

  const ep = parseNfoContent(epXml);
  assert.equal(ep.kind, 'episodedetails');
  assert.equal(ep.data.showTitle, 'Severance');
  assert.equal(ep.data.season, 1);
  assert.equal(ep.data.episode, 1);
});

test('mergeNfoData prioritizes primary (.archos.nfo) over secondary (.nfo)', () => {
  const primary = {
    title: 'Titolo Italiano',
    overview: 'Trama in italiano',
    genres: ['Fantascienza'],
    directors: ['Regista A'],
    writers: [],
    studios: [],
    countries: [],
    tags: [],
    actors: [{ name: 'Attore 1', role: '', thumb: '' }],
    trailers: [],
  };
  const secondary = {
    title: 'English Title',
    originalTitle: 'English Title',
    overview: 'English plot',
    rating: 8.5,
    tmdbId: '12345',
    genres: ['Sci-Fi'],
    directors: ['Regista A', 'Regista B'],
    writers: ['Writer 1'],
    studios: ['Studio X'],
    countries: ['USA'],
    tags: [],
    actors: [{ name: 'Attore 1', role: 'Hero', thumb: 'https://example.com/a.jpg' }],
    trailers: [],
  };

  const merged = mergeNfoData(primary, secondary);
  assert.equal(merged.title, 'Titolo Italiano');
  assert.equal(merged.originalTitle, 'English Title');
  assert.equal(merged.overview, 'Trama in italiano');
  assert.equal(merged.rating, 8.5);
  assert.equal(merged.tmdbId, '12345');
  assert.deepEqual(merged.genres, ['Fantascienza']);
  assert.deepEqual(merged.directors, ['Regista A', 'Regista B']);
  assert.equal(merged.actors[0].role, 'Hero');
  assert.equal(merged.actors[0].thumb, 'https://example.com/a.jpg');
});
